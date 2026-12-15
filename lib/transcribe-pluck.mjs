// The sound a guitar transcription is played back with: a plucked string made
// by sending a pulse round a delay line that dulls it a little each lap
// (Karplus–Strong), so the page carries no samples. No Web Audio here, so it
// can be tested.

export const hertzOf = pitch => 440 * 2 ** ((pitch - 69) / 12);

// How long the note itself rings (to −60 dB): about six seconds on the low E
// string, two at the top of the neck.
const ringSeconds = pitch => Math.max(2, Math.min(6.5, 6.5 - (pitch - 40) * 0.09));
// How long its brightness lasts: the time the partials around BRIGHT_HERTZ take to fade as far.
const BRIGHT_HERTZ = 2000;
const BRIGHT_SECONDS = 1;
const MAX_PASSES = 12;
// Where the string is plucked, as a share of its length from the bridge, and how sharp the pluck is.
const PLUCK_AT = 0.18;
const PLUCK_HERTZ = 3000;
// No note is held longer than this; the tail is faded out there.
const MAX_SECONDS = 4;
const FADE_SECONDS = 0.05;
const SILENT = Math.log(1000);

// One pluck of `pitch` (a MIDI number) at `rate` samples a second:
// { samples, tune }. The delay line is a whole number of samples long, so the
// string comes out a few cents off; playing it `tune` times as fast puts it on pitch.
export function pluckedString(pitch, rate) {
  const hertz = hertzOf(pitch);
  // Each lap the sound is averaged with its neighbour, which takes the top
  // off it. A low string laps slowly, so it gets several passes a lap, or it
  // would stay bright for most of a minute.
  const perPass = (Math.PI * BRIGHT_HERTZ / rate) ** 2 / 2;
  const passes = Math.max(1, Math.min(MAX_PASSES, Math.round(SILENT / BRIGHT_SECONDS / (hertz * perPass))));
  // Every pass delays the sound by half a sample; the line makes up the rest of one period.
  const length = Math.max(2, Math.round(rate / hertz - passes / 2));
  const sounding = rate / (length + passes / 2);
  // What a lap has to lose for the note to ring as long as it should, less what the averaging already takes from it.
  const loss = Math.exp(Math.min(0, -SILENT / (sounding * ringSeconds(pitch)) + passes * (Math.PI * sounding / rate) ** 2 / 2));

  // A string pulled aside at one point and let go sends a square pulse round
  // itself, as wide as the pluck is far along the string. Its corners are
  // rounded off to half power at PLUCK_HERTZ: a fingertip is not a point.
  const wide = Math.max(1, Math.round(PLUCK_AT * length));
  const line = Float32Array.from({ length }, (_, i) => (i < wide ? 1 : 0) - wide / length);
  const rounding = Math.round(Math.log(Math.SQRT1_2) / Math.log(Math.cos(Math.PI * PLUCK_HERTZ / rate)));
  for (let pass = 0; pass < rounding; pass++) {
    const first = line[0];
    for (let i = 0; i < length; i++) line[i] = (line[i] + (i + 1 < length ? line[i + 1] : first)) / 2;
  }

  const samples = new Float32Array(Math.round(Math.min(MAX_SECONDS, ringSeconds(pitch)) * rate));
  const before = new Float32Array(passes);
  let at = 0;
  for (let n = 0; n < samples.length; n++) {
    let value = line[at];
    for (let pass = 0; pass < passes; pass++) {
      const averaged = (value + before[pass]) / 2;
      before[pass] = value;
      value = averaged;
    }
    value *= loss;
    line[at] = value;
    at = (at + 1) % length;
    samples[n] = value;
  }

  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  const fade = Math.round(FADE_SECONDS * rate);
  for (let n = 0; n < samples.length; n++) samples[n] *= Math.min(1, (samples.length - 1 - n) / fade) / (peak || 1);
  return { samples, tune: hertz / sounding };
}
