// Everything the page does with sound: decode a file, cut and resample the
// window to transcribe, encode it for upload, and play it back next to the notes.

const MAX_FILE_BYTES = 40 * 1024 * 1024;
let context;
export function audioContext() {
  context ||= new (window.AudioContext || window.webkitAudioContext)();
  return context;
}

export async function decode(arrayBuffer) {
  let buffer;
  try { buffer = await audioContext().decodeAudioData(arrayBuffer); }
  catch { throw new Error('这个文件读不出声音，换成 MP3、M4A 或 WAV 试试。'); }
  if (buffer.duration < 1) throw new Error('录音太短了，至少要 1 秒。');
  return buffer;
}

export async function decodeFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error('文件太大了，请先剪一段 40 MB 以内的录音。');
  return decode(await file.arrayBuffer());
}

// One window of the recording, mixed to mono at the given rate.
export async function monoWindow(buffer, start, seconds, rate) {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.round(seconds * rate)), rate);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0, start, seconds);
  return (await offline.startRendering()).getChannelData(0);
}

// Mono samples -> the 16-bit WAV data URL the Worker expects.
export function wavDataUrl(samples, rate) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('录音没能打包，请重试。'));
    reader.readAsDataURL(new Blob([view.buffer], { type: 'audio/wav' }));
  });
}

// Loudest sample in each of `count` equal slices, for the overview strip.
export function peaks(buffer, count) {
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / count));
  // Looking at every 16th sample is plenty for a strip this small.
  const stride = Math.max(1, Math.floor(step / 256));
  const out = [];
  for (let i = 0; i < count; i++) {
    let peak = 0;
    for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += stride) peak = Math.max(peak, Math.abs(data[j]));
    out.push(peak);
  }
  const top = Math.max(...out, 0.01);
  return out.map(p => p / top);
}

// Plays the recording's window, the notes as plucked tones, or both, on one
// clock, so what you hear lines up with the playhead. Returns the playhead
// reader and a stop function.
export function play({ buffer, start, seconds, notes, mix, from = 0, onEnd }) {
  const ctx = audioContext();
  ctx.resume();
  const t0 = ctx.currentTime + 0.08;
  const sources = [];
  const out = ctx.createGain();
  out.connect(ctx.destination);
  if (buffer && mix !== 'notes') {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = mix === 'both' ? 0.7 : 1;
    source.connect(gain).connect(out);
    source.start(t0, start + from, Math.max(0, seconds - from));
    sources.push(source);
  }
  if (mix !== 'original') {
    // Chords add up; the compressor keeps a dense passage from clipping.
    const bus = ctx.createDynamicsCompressor();
    bus.connect(out);
    for (const note of notes) {
      if (note.offset <= from || note.onset >= seconds) continue;
      const at = t0 + Math.max(0, note.onset - from);
      const end = t0 + Math.min(seconds, note.offset) - from;
      const tone = ctx.createOscillator();
      tone.type = 'triangle';
      tone.frequency.value = 440 * 2 ** ((note.pitch - 69) / 12);
      const gain = ctx.createGain();
      // A fast attack and a long decay: closer to a string than a held beep.
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.22, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.05, Math.max(at + 0.03, end));
      gain.gain.exponentialRampToValueAtTime(0.0001, Math.max(at + 0.03, end) + 0.12);
      tone.connect(gain).connect(bus);
      tone.start(at);
      tone.stop(Math.max(at + 0.03, end) + 0.14);
      sources.push(tone);
    }
  }
  let stopped = false;
  const timer = setTimeout(() => { if (!stopped) { stop(); onEnd?.(); } }, (seconds - from + 0.25) * 1000);
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const source of sources) { try { source.stop(); } catch { /* not started yet */ } }
    out.disconnect();
  }
  return { stop, time: () => Math.max(0, Math.min(seconds, ctx.currentTime - t0 + from)) };
}
