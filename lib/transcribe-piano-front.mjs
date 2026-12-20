// The piano model's front end: what its network is given to look at. A port
// of Transkun 2.0.1's (see transcribe-piano.mjs), in plain JavaScript because
// the same arithmetic as an ONNX graph spent most of its time in the Fourier
// transform. Frames of 4096 samples every 1024, the loudness evened out over
// the segment, six windows a frame, the power spectrum averaged over the
// channels, 229 mel bands, a logarithm. Out comes [691, 229, 6] as one Float32Array.
//
// Two things make it cheaper without changing the numbers:
//   - evening out is linear, so FFT((x - mean) / std * window) = (FFT(x * window) - mean * FFT(window)) / std;
//   - segments overlap by half, so the raw spectra of the frames two segments share are computed once.
const N = 4096, HALF = N / 2, BINS = HALF + 1, WINDOWS = 6, MELS = 229;
const HOP = 1024, SEG = 705600, FRAMES = 691, STEP_FRAMES = 345;
const EPS = 1e-5;

// Complex FFT of HALF points, in place.
const cosT = new Float64Array(HALF / 2), sinT = new Float64Array(HALF / 2), rev = new Uint16Array(HALF);
for (let k = 0; k < HALF / 2; k++) { cosT[k] = Math.cos(2 * Math.PI * k / HALF); sinT[k] = Math.sin(2 * Math.PI * k / HALF); }
for (let i = 0, bits = Math.log2(HALF); i < HALF; i++) {
  let r = 0;
  for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
  rev[i] = r;
}
function fft(re, im) {
  for (let i = 0; i < HALF; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= HALF; size <<= 1) {
    const half = size >> 1, step = HALF / size;
    for (let i = 0; i < HALF; i += size) {
      for (let j = i, k = 0; j < i + half; j++, k += step) {
        const c = cosT[k], s = sinT[k], xr = re[j + half], xi = im[j + half];
        const tr = xr * c + xi * s, ti = xi * c - xr * s;
        re[j + half] = re[j] - tr; im[j + half] = im[j] - ti;
        re[j] += tr; im[j] += ti;
      }
    }
  }
}
// Real FFT of N points through the complex one: out gets BINS (re, im) pairs.
const twistC = new Float64Array(BINS), twistS = new Float64Array(BINS);
for (let k = 0; k < BINS; k++) { twistC[k] = Math.cos(2 * Math.PI * k / N); twistS[k] = Math.sin(2 * Math.PI * k / N); }
const zr = new Float64Array(HALF), zi = new Float64Array(HALF);
function realFft(x, out, at) {
  for (let n = 0; n < HALF; n++) { zr[n] = x[2 * n]; zi[n] = x[2 * n + 1]; }
  fft(zr, zi);
  for (let k = 0; k < BINS; k++) {
    const a = k % HALF, b = (HALF - k) % HALF;
    const er = (zr[a] + zr[b]) / 2, ei = (zi[a] - zi[b]) / 2;      // even samples
    const or = (zi[a] + zi[b]) / 2, oi = (zr[b] - zr[a]) / 2;      // odd samples
    out[at + 2 * k] = er + twistC[k] * or + twistS[k] * oi;
    out[at + 2 * k + 1] = ei + twistC[k] * oi - twistS[k] * or;
  }
}

// tables: public/models/transkun/front.bin as a Float32Array, the six windows [6 * 4096] and then the mel filters [2049 * 229].
export function pianoFrontEnd(tables) {
  const wins = tables.subarray(0, WINDOWS * N), dense = tables.subarray(WINDOWS * N);
  // Each mel band only touches a short run of bins.
  const bands = [];
  for (let m = 0; m < MELS; m++) {
    let lo = -1, hi = -1;
    for (let k = 0; k < BINS; k++) if (dense[k * MELS + m] !== 0) { if (lo < 0) lo = k; hi = k; }
    const weights = new Float64Array(lo < 0 ? 0 : hi - lo + 1);
    for (let k = 0; k < weights.length; k++) weights[k] = dense[(lo + k) * MELS + m];
    bands.push({ lo: Math.max(lo, 0), weights });
  }
  // FFT of each window, for taking the mean out afterwards.
  const windowSpectra = new Float64Array(WINDOWS * BINS * 2);
  const scratch = new Float64Array(N);
  for (let w = 0; w < WINDOWS; w++) {
    for (let n = 0; n < N; n++) scratch[n] = wins[w * N + n];
    realFft(scratch, windowSpectra, w * BINS * 2);
  }
  const shared = new Map();   // global frame number -> raw spectra [channels][WINDOWS * BINS * 2]
  const power = new Float64Array(BINS);
  let framesComputed = 0;

  function rawSpectra(samples, k) {      // one channel's frame k of this segment, all six windows
    const out = new Float32Array(WINDOWS * BINS * 2);
    const first = k * HOP - HALF;
    for (let w = 0; w < WINDOWS; w++) {
      for (let n = 0; n < N; n++) {
        const s = first + n;
        scratch[n] = s >= 0 && s < SEG ? samples[s] * wins[w * N + n] : 0;
      }
      realFft(scratch, out, w * BINS * 2);
    }
    framesComputed++;
    return out;
  }

  // segments: one Float32Array of SEG samples per channel; index: which segment of the piece this is.
  function features(segments, index) {
    const C = segments.length;
    // Mean and deviation over every frame of the segment, as the model takes them (samples near the middle count four times).
    let sum = 0, squares = 0;
    for (const samples of segments) {
      const p1 = new Float64Array(SEG + 1), p2 = new Float64Array(SEG + 1);
      for (let s = 0; s < SEG; s++) { p1[s + 1] = p1[s] + samples[s]; p2[s + 1] = p2[s] + samples[s] * samples[s]; }
      for (let k = 0; k < FRAMES; k++) {
        const lo = Math.max(0, k * HOP - HALF), hi = Math.min(SEG, k * HOP + HALF);
        sum += p1[hi] - p1[lo]; squares += p2[hi] - p2[lo];
      }
    }
    const count = C * FRAMES * N;
    const mean = sum / count;
    const deviation = Math.max(Math.sqrt(Math.max(0, squares - count * mean * mean) / (count - 1)), 1e-8);
    const scale = 1 / (deviation * deviation * N * C);     // 1/std² for the power, 1/N for the orthonormal FFT, 1/C for the channel mean
    const out = new Float32Array(FRAMES * MELS * WINDOWS);
    const base = index * STEP_FRAMES;
    for (let k = 0; k < FRAMES; k++) {
      // Frames 2..687 lie wholly inside the segment, so the next segment sees the same samples for them.
      const inside = k >= 2 && k <= 687;
      let spectra = inside ? shared.get(base + k) : null;
      if (!spectra) {
        spectra = segments.map(samples => rawSpectra(samples, k));
        if (inside && k >= STEP_FRAMES + 2) shared.set(base + k, spectra);
      }
      for (let w = 0; w < WINDOWS; w++) {
        power.fill(0);
        const at = w * BINS * 2;
        for (let c = 0; c < C; c++) {
          const raw = spectra[c];
          for (let b = 0; b < BINS; b++) {
            const re = raw[at + 2 * b] - mean * windowSpectra[at + 2 * b];
            const im = raw[at + 2 * b + 1] - mean * windowSpectra[at + 2 * b + 1];
            power[b] += re * re + im * im;
          }
        }
        for (let m = 0; m < MELS; m++) {
          const { lo, weights } = bands[m];
          let mel = 0;
          for (let i = 0; i < weights.length; i++) mel += power[lo + i] * weights[i];
          out[(k * MELS + m) * WINDOWS + w] = (Math.log(mel * scale + EPS) - Math.log(EPS)) / -Math.log(EPS);
        }
      }
    }
    for (const frame of shared.keys()) if (frame < base + STEP_FRAMES) shared.delete(frame);
    return out;
  }
  return { features, framesComputed: () => framesComputed };
}
