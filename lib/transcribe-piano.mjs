// The piano model, outside its neural network. A piano's notes on the
// transcribe page come from Transkun 2.0.1 (Yujia Yan, Frank Cwitkowitz and
// Zhiyao Duan, MIT): a network scores every note there could be, as a key with
// a first and a last frame, and the best set of notes that do not overlap is
// then chosen for each key. The network runs as ONNX graphs
// (public/models/transkun/). This is the rest, ported from the package and
// checked against it note for note: how a recording is cut into overlapping
// segments, the choosing, and how the segments' notes are joined.

export const PIANO_SAMPLE_RATE = 44100;
const HOP = 1024;
export const SEGMENT_SAMPLES = 705600;   // 16 s
const STEP_SAMPLES = 353280;             // a segment starts every 8 s
const PAD_SAMPLES = 352800;              // silence before the recording and after it
export const FRAMES = 691;
const LAST_FRAME = 689;
const FIRST_START = 344;
const STEP_FRAMES = STEP_SAMPLES / HOP;
const FRAME_SECONDS = HOP / PIANO_SAMPLE_RATE;
// What the network follows: the sustain pedal, the soft pedal, and the 88 keys by MIDI number.
const SUSTAIN = -64;
const SOFT = -67;
export const TRACKS = [SUSTAIN, SOFT, ...Array.from({ length: 88 }, (_, i) => 21 + i)];
// How many numbers the network hands on for each track and frame.
export const WIDTH = 256;

// The segments a recording of `length` samples is cut into. Samples `from` to
// `to` of the recording go into the segment at `into`; the rest of it is
// silence. `begins` is the time of the segment's first sample.
export function pianoSegments(length) {
  const out = [];
  for (let at = 0; at < length + 2 * PAD_SAMPLES; at += STEP_SAMPLES) {
    const from = Math.max(0, at - PAD_SAMPLES);
    const to = Math.min(length, at + SEGMENT_SAMPLES - PAD_SAMPLES);
    out.push({ from, to, into: from + PAD_SAMPLES - at, begins: (at - PAD_SAMPLES) / PIANO_SAMPLE_RATE });
  }
  return out;
}

// The best set of notes for each track: intervals of frames that do not
// overlap and whose scores add up to the most. scores[(p * frames + b) * frames + e]
// is the score of a note on track p from frame b to frame e; start[p] is the
// frame the track is free from, where the segment before left it.
export function chooseIntervals(scores, start, frames = FRAMES, tracks = TRACKS.length) {
  const out = [];
  const best = new Float32Array(frames);
  const jump = new Int32Array(frames - 1);
  for (let p = 0; p < tracks; p++) {
    const base = p * frames * frames;
    const last = scores[base + (frames - 1) * frames + frames - 1];
    best[frames - 1] = last > 0 ? last : 0;
    for (let t = frames - 2; t >= 0; t--) {
      const row = base + t * frames;
      let to = -1;
      let value = -Infinity;
      for (let e = t + 1; e < frames; e++) {
        const v = Math.fround(best[e] + scores[row + e]);
        if (v > value) { value = v; to = e; }
      }
      const skip = best[t + 1];
      const take = value > skip;
      jump[t] = take ? to - t - 1 : -1;
      const single = scores[row + t];
      best[t] = (take ? value : skip) + (single > 0 ? single : 0);
    }
    const found = [];
    let j = start[p];
    while (j < frames - 1) {
      if (scores[base + j * frames + j] > 0) found.push([j, j]);
      if (jump[j] < 0) j += 1;
      else { const end = jump[j] + j + 1; found.push([j, end]); j = end; }
    }
    if (last > 0) found.push([frames - 1, frames - 1]);
    out.push(found);
  }
  return out;
}

// What the second graph needs to say how hard each chosen note was struck and
// where in its frames it starts and ends: the network's numbers at the note's
// first frame and at its last, one row a note.
export function intervalRows(intervals, context) {
  const count = intervals.reduce((sum, found) => sum + found.length, 0);
  const first = new Float32Array(count * WIDTH);
  const last = new Float32Array(count * WIDTH);
  let n = 0;
  for (let p = 0; p < intervals.length; p++) {
    for (const [begin, end] of intervals[p]) {
      first.set(context.subarray((p * FRAMES + begin) * WIDTH, (p * FRAMES + begin + 1) * WIDTH), n * WIDTH);
      last.set(context.subarray((p * FRAMES + end) * WIDTH, (p * FRAMES + end + 1) * WIDTH), n * WIDTH);
      n++;
    }
  }
  return { count, first, last };
}

// The mean of a continuous Bernoulli distribution with this logit, as
// torch.distributions.ContinuousBernoulli computes it.
export function continuousBernoulliMean(logit) {
  const eps = 1.1920929e-7;
  const p = Math.min(1 - eps, Math.max(eps, 1 / (1 + Math.exp(-logit))));
  if (p <= 0.499 || p > 0.501) return p / (2 * p - 1) + 1 / (Math.log1p(-p) - Math.log(p));
  const x = p - 0.5;
  return 0.5 + (1 / 3 + 16 / 45 * x * x) * x;
}

const byTime = (a, b) => a.start - b.start || a.end - b.end || a.pitch - b.pitch;

// One segment's notes from its chosen intervals and the second graph's answer:
// `velocity` is 128 scores a note, `refined` four numbers a note (where in its
// first and last frame it starts and ends, and whether it starts and ends in
// this segment at all). `last` is, for each track, the frame its last finished note ends on.
export function segmentNotes(intervals, velocity, refined) {
  const notes = [];
  const last = [];
  let n = 0;
  for (let p = 0; p < intervals.length; p++) {
    let lastEnd = 0;
    let lastFrame = 0;
    for (const [begin, end] of intervals[p]) {
      let loudest = 0;
      for (let v = 1; v < 128; v++) if (velocity[n * 128 + v] > velocity[n * 128 + loudest]) loudest = v;
      const shift = i => Math.min(0.5, Math.max(-0.5, (continuousBernoulliMean(refined[n * 4 + i]) - 0.5) / 0.99));
      let start = (begin + shift(0)) * FRAME_SECONDS;
      let stop = (end + shift(1)) * FRAME_SECONDS;
      const hasOnset = begin > 0 || refined[n * 4 + 2] > 0;
      const hasOffset = end < LAST_FRAME || refined[n * 4 + 3] > 0;
      start = Math.max(start, lastEnd);
      stop = Math.max(stop, start + 1e-8);
      lastEnd = stop;
      notes.push({ start, end: stop, pitch: TRACKS[p], velocity: loudest, hasOnset, hasOffset });
      if (hasOffset) lastFrame = end;
      n++;
    }
    last.push(lastFrame);
  }
  notes.sort(byTime);
  return { notes, last };
}

// Joins the notes of one segment after another: a note cut by the end of a
// segment is carried on by the next, and one both segments found is kept once.
export function pianoJoiner() {
  const byTrack = new Map();
  let start = new Array(TRACKS.length).fill(FIRST_START);
  return {
    // Where each track is free from in the segment about to be looked at.
    start: () => start,
    add({ notes, last }, begins) {
      start = last.map(frame => Math.max(frame - STEP_FRAMES, 0));
      for (const note of notes) {
        note.start = Math.max(note.start + begins, 0);
        note.end = Math.max(note.end + begins, note.start);
      }
      for (const note of notes) {
        const list = byTrack.get(note.pitch) || byTrack.set(note.pitch, []).get(note.pitch);
        const before = list[list.length - 1];
        if (before && note.start < before.end) {
          if (note.hasOnset) list[list.length - 1] = note;
          else { before.hasOffset = note.hasOffset; before.end = Math.max(note.end, before.end); }
          continue;
        }
        if (note.hasOnset) list.push(note);
      }
    },
    finish() {
      const all = [];
      for (const list of byTrack.values()) {
        if (list.length) list[list.length - 1].hasOffset = true;
        for (const note of list) if (note.hasOffset) all.push(note);
      }
      // The same key cannot sound twice at once: the earlier note ends where the later starts.
      all.sort(byTime);
      const latest = new Map();
      for (const note of all) {
        const before = latest.get(note.pitch);
        if (before && before.end > note.start) before.end = note.start;
        latest.set(note.pitch, note);
      }
      all.sort(byTime);
      return all.filter(note => note.start < note.end);
    },
  };
}

const round3 = value => Math.round(value * 1000) / 1000;

// The model's notes as the page keeps them: rows of [onset s, offset s, MIDI
// pitch, strength 0-1] where the keys go down and come up, and the sustain
// pedal as [down, up], all within the `seconds` that were listened to. The
// soft pedal is left out: nothing on the page plays it.
export function pianoRows(events, seconds) {
  const rows = [];
  const held = [];
  for (const { start, end, pitch, velocity } of events) {
    const from = round3(start);
    if (from >= seconds || pitch === SOFT) continue;
    const to = round3(Math.min(end, seconds));
    if (pitch === SUSTAIN) { if (to > from) held.push([from, to]); continue; }
    rows.push([from, Math.max(to, round3(from + 0.01)), pitch, Math.max(0.01, round3(velocity / 127))]);
  }
  rows.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  held.sort((a, b) => a[0] - b[0]);
  const pedal = [];
  for (const [down, up] of held) {
    const last = pedal[pedal.length - 1];
    if (last && down <= last[1]) last[1] = Math.max(last[1], up);
    else pedal.push([down, up]);
  }
  return { rows, pedal };
}

// Whether a browser gets the model. It needs a graphics card it can compute
// on, and about 2 GB of memory while it runs, which rules out phones and
// tablets. And it has to be a browser the model was run in and scored
// (`checked`): Chrome and its relatives, and Safari on a Mac. Everything else
// keeps the small detector. `memory` is navigator.deviceMemory in GB, where a
// browser tells it.
export function pianoModelFits({ gpu, mobile, memory, checked }) {
  return Boolean(gpu) && Boolean(checked) && !mobile && !(memory < 8);
}

// What a click on a piano does. `promised` is what the page was showing when
// the click came: that a piano stays in this browser. `failed` is that the
// model has already failed here, after which the page uses its detector and
// the model that listens. `provider` is what the browser answers at the click.
//
// One rule above the rest: a click made under that promise never sends the
// recording anywhere. The page asks whether the model can run more than once,
// and the answers can differ or arrive late (a graphics card can be there for
// one question and gone for the next), so the promise can be on screen when
// the model cannot run, or after it failed. Those are failures the visitor is
// told about, and the other way then takes a click made without the promise.
export function pianoRoute({ provider, promised, failed = false }) {
  if (failed) return promised ? 'failed' : 'detector';
  return provider ? 'model' : promised ? 'failed' : 'detector';
}

// Whether the page may say a piano stays in this browser: the model can run
// here and has not failed here.
export function pianoStaysHere({ provider, failed }) {
  return Boolean(provider) && !failed;
}

// Whether a user agent is one of those browsers. Chrome's family is told by
// navigator.userAgentData, which only it has (`brands`); Safari by its name
// with a version in front and nobody else's name beside it.
export function pianoModelChecked(agent, brands) {
  return Boolean(brands) || (/Version\/\d+[\d.]* Safari\//.test(agent) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/.test(agent));
}
