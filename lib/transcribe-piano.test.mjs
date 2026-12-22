import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FRAMES, PIANO_SAMPLE_RATE, SEGMENT_SAMPLES, TRACKS, WIDTH, chooseIntervals, continuousBernoulliMean, intervalRows,
  pianoJoiner, pianoModelChecked, pianoModelFits, pianoRows, pianoSegments, segmentNotes,
} from './transcribe-piano.mjs';
import { pianoRoute, pianoStaysHere } from './transcribe-piano-route.mjs';
import { pianoFrontEnd } from './transcribe-piano-front.mjs';
import { readCandidates } from './transcribe.mjs';

const FRAME = 1024 / PIANO_SAMPLE_RATE;
const near = (a, b, within = 1e-9) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);
// The same numbers every run.
function dice(seed) {
  let state = seed;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
}

test('a recording is cut into 16-second segments every 8 seconds, with silence around it', () => {
  const length = 30 * PIANO_SAMPLE_RATE;
  const plan = pianoSegments(length);
  assert.equal(plan.length, 6);
  assert.deepEqual(plan[0], { from: 0, to: 352800, into: 352800, begins: -8 });
  near(plan[1].begins, (353280 - 352800) / PIANO_SAMPLE_RATE);
  const seen = new Uint8Array(length);
  for (const { from, to, into, begins } of plan) {
    assert.ok(into >= 0 && into + Math.max(0, to - from) <= SEGMENT_SAMPLES);
    // A sample sits in its segment where its time says.
    if (to > from) near(begins + into / PIANO_SAMPLE_RATE, from / PIANO_SAMPLE_RATE);
    for (let s = from; s < to; s++) seen[s]++;
  }
  // Every sample is heard twice, but for the few at the seams.
  assert.ok(seen.every(times => times >= 1 && times <= 2));
  // The last segments of a short recording hold nothing, and say so.
  assert.deepEqual(pianoSegments(PIANO_SAMPLE_RATE).map(({ from, to }) => Math.max(0, to - from)), [44100, 43620, 0]);
  assert.equal(pianoSegments(0).length, 2);
});

// Every way of laying notes end to end from frame `from`, the slow way.
function bestTotal(scores, frames, from) {
  const memo = new Map();
  const single = t => Math.max(0, scores[t * frames + t]);
  function after(t) {            // the most from frame t on, t's own one-frame note not counted
    if (t >= frames - 1) return 0;
    if (memo.has(t)) return memo.get(t);
    let most = single(t + 1) + after(t + 1);
    for (let e = t + 1; e < frames; e++) most = Math.max(most, scores[t * frames + e] + single(e) + after(e));
    memo.set(t, most);
    return most;
  }
  return single(from) + after(from);
}

test('the notes chosen for a key are the set that scores the most', () => {
  const random = dice(7);
  const frames = 7;
  for (let round = 0; round < 200; round++) {
    const scores = Float32Array.from({ length: 2 * frames * frames }, () => Math.round(random() * 40 - 28));
    const start = [Math.floor(random() * 3), 0];
    const chosen = chooseIntervals(scores, start, frames, 2);
    assert.equal(chosen.length, 2);
    for (let p = 0; p < 2; p++) {
      const own = scores.subarray(p * frames * frames, (p + 1) * frames * frames);
      let total = 0;
      let free = start[p];
      for (const [begin, end] of chosen[p]) {
        assert.ok(begin >= free && end >= begin && end < frames, `round ${round}: ${JSON.stringify(chosen[p])}`);
        total += own[begin * frames + end];
        free = end;
      }
      assert.equal(total, bestTotal(own, frames, start[p]), `round ${round}, track ${p}`);
    }
  }
});

test('a key nothing scores for gets no notes', () => {
  const frames = 5;
  assert.deepEqual(chooseIntervals(new Float32Array(frames * frames).fill(-3), [0], frames, 1), [[]]);
  const one = new Float32Array(frames * frames).fill(-3);
  one[1 * frames + 3] = 9;
  assert.deepEqual(chooseIntervals(one, [0], frames, 1), [[[1, 3]]]);
  // A note that began before where the key is free from is not picked up again.
  assert.deepEqual(chooseIntervals(one, [2], frames, 1), [[]]);
});

test('each chosen note takes the network\'s numbers at its first and last frame', () => {
  const context = new Float32Array(TRACKS.length * FRAMES * WIDTH);
  const mark = (track, frame, value) => context.fill(value, (track * FRAMES + frame) * WIDTH, (track * FRAMES + frame + 1) * WIDTH);
  mark(2, 10, 1); mark(2, 14, 2); mark(5, 0, 3); mark(5, 690, 4);
  const intervals = TRACKS.map(() => []);
  intervals[2] = [[10, 14]];
  intervals[5] = [[0, 690]];
  const { count, first, last } = intervalRows(intervals, context);
  assert.equal(count, 2);
  assert.deepEqual([first[0], first[WIDTH - 1], last[0], first[WIDTH], last[2 * WIDTH - 1]], [1, 1, 2, 3, 4]);
});

test('the mean of a continuous Bernoulli', () => {
  near(continuousBernoulliMean(0), 0.5);
  near(continuousBernoulliMean(Math.log(3)), 1.5 + 1 / (Math.log(0.25) - Math.log(0.75)), 1e-12);
  for (const logit of [0.001, 0.0039, 0.0041, 0.3, 2, 9, 40]) {
    near(continuousBernoulliMean(logit) + continuousBernoulliMean(-logit), 1, 1e-6);
    assert.ok(continuousBernoulliMean(logit) > 0.5 && continuousBernoulliMean(logit) < 1);
  }
  // The two formulas meet where one hands over to the other.
  near(continuousBernoulliMean(0.00399), continuousBernoulliMean(0.00401), 1e-5);
});

test('a segment\'s notes: time within the frame, loudness, and whether it starts and ends here', () => {
  const intervals = TRACKS.map(() => []);
  intervals[0] = [[100, 140]];                 // the sustain pedal
  intervals[2 + 39] = [[0, 50], [50, 689]];    // middle C, cut at both ends of the segment
  const velocity = new Float32Array(3 * 128);
  velocity[0 * 128 + 127] = 5; velocity[1 * 128 + 64] = 5; velocity[2 * 128 + 30] = 5;
  // start and end sit in the middle of their frames; the third and fourth say the note is whole.
  const refined = Float32Array.from([0, 0, 1, 1, /**/ 0, 0, -1, 1, /**/ 0, 0, 1, -1]);
  const { notes, last } = segmentNotes(intervals, velocity, refined);
  assert.deepEqual(notes.map(n => [n.pitch, n.velocity, n.hasOnset, n.hasOffset]),
    [[60, 64, false, true], [60, 30, true, false], [-64, 127, true, true]]);
  near(notes[0].start, 0); near(notes[0].end, 50 * FRAME); near(notes[2].start, 100 * FRAME);
  assert.equal(last[0], 140);
  assert.equal(last[2 + 39], 50);              // the note still sounding does not count as finished
  assert.equal(last[1], 0);
  // A sure answer moves a note by a little under half a frame, and a note never starts before the one before it ends.
  const most = (continuousBernoulliMean(40) - 0.5) / 0.99;
  assert.ok(most > 0.4 && most < 0.5);
  const late = segmentNotes(intervals, velocity, Float32Array.from([40, -40, 1, 1, /**/ 0, 40, 1, 1, /**/ -40, 0, 1, 1])).notes;
  near(late.find(n => n.pitch === -64).start, (100 + most) * FRAME, 1e-9);
  near(late.find(n => n.pitch === -64).end, (140 - most) * FRAME, 1e-9);
  const [first, second] = late.filter(n => n.pitch === 60);
  near(first.end, (50 + most) * FRAME, 1e-9);
  assert.equal(second.start, first.end);
});

const note = (start, end, pitch, more = {}) => ({ start, end, pitch, velocity: 80, hasOnset: true, hasOffset: true, ...more });

test('segments are joined: a note cut by a segment\'s end is carried on, one found twice is kept once', () => {
  const joiner = pianoJoiner();
  assert.ok(joiner.start().every(frame => frame === 344));
  assert.equal(joiner.start().length, TRACKS.length);
  const last = TRACKS.map(() => 0);
  last[2] = 500;
  joiner.add({ notes: [note(9, 10, 60), note(14, 16, 64, { hasOffset: false }), note(12, 13, 67)], last }, -8);
  // A key is free in the next segment from where its last finished note ended, eight seconds earlier.
  assert.equal(joiner.start()[2], 155);
  assert.equal(joiner.start()[3], 0);
  joiner.add({
    notes: [note(4, 5, 67), note(6, 9, 64, { hasOnset: false }), note(10, 11, 72), note(15.5, 16, 76, { hasOffset: false })],
    last: TRACKS.map(() => 0),
  }, 0);
  joiner.add({ notes: [note(7.5, 9, 76, { hasOnset: false })], last: TRACKS.map(() => 0) }, 8);
  const all = joiner.finish();
  assert.deepEqual(all.map(n => [n.start, n.end, n.pitch]), [[1, 2, 60], [4, 5, 67], [6, 9, 64], [10, 11, 72], [15.5, 17, 76]]);
});

test('joining: a note before the recording starts at zero, and a key struck again takes over', () => {
  const joiner = pianoJoiner();
  joiner.add({ notes: [note(7.9, 8.5, 60), note(9, 12.5, 62)], last: TRACKS.map(() => 0) }, -8);
  joiner.add({ notes: [note(4.2, 5, 62, { hasOnset: true })], last: TRACKS.map(() => 0) }, 0);
  const all = joiner.finish();
  near(all[0].start, 0); near(all[0].end, 0.5);
  // The second segment heard the same key struck before the first one's note ended: its note stands, as in the package.
  assert.deepEqual(all.slice(1).map(n => [n.start, n.end, n.pitch]), [[4.2, 5, 62]]);
  // A note still waiting for its end when the recording runs out is kept.
  const open = pianoJoiner();
  open.add({ notes: [note(8, 9, 60, { hasOffset: false })], last: TRACKS.map(() => 0) }, 0);
  assert.equal(open.finish().length, 1);
});

test('the page\'s rows: keys within the window, loudness from 0 to 1, pedal spans merged, no soft pedal', () => {
  const events = [
    { start: 0.0004, end: 1.23456, pitch: 60, velocity: 127 },
    { start: 2, end: 31, pitch: 64, velocity: 0 },
    { start: 2, end: 2.0001, pitch: 48, velocity: 64 },
    { start: 30, end: 31, pitch: 72, velocity: 90 },
    { start: 1, end: 3, pitch: -64, velocity: 127 },
    { start: 3, end: 4, pitch: -64, velocity: 127 },
    { start: 6, end: 40, pitch: -64, velocity: 127 },
    { start: 5, end: 5.0001, pitch: -64, velocity: 127 },
    { start: 0, end: 30, pitch: -67, velocity: 127 },
  ];
  const { rows, pedal } = pianoRows(events, 30);
  assert.deepEqual(rows, [[0, 1.235, 60, 1], [2, 2.01, 48, 0.504], [2, 30, 64, 0.01]]);
  assert.deepEqual(pedal, [[1, 4], [6, 30]]);
  assert.deepEqual(pianoRows([], 30), { rows: [], pedal: [] });
});

test('the model is for computers with a graphics card to compute on, in a browser it was checked in', () => {
  const fits = { gpu: {}, mobile: false, memory: 8, checked: true };
  assert.equal(pianoModelFits(fits), true);
  // Safari does not say how much memory there is.
  assert.equal(pianoModelFits({ ...fits, memory: undefined }), true);
  assert.equal(pianoModelFits({ ...fits, gpu: null }), false);
  assert.equal(pianoModelFits({ ...fits, gpu: undefined }), false);
  assert.equal(pianoModelFits({ ...fits, mobile: true }), false);
  assert.equal(pianoModelFits({ ...fits, memory: 4 }), false);
  assert.equal(pianoModelFits({ ...fits, checked: false }), false);
});

test('a page that said the piano stays here never goes the other way by itself', () => {
  assert.equal(pianoRoute({ provider: 'webgpu', promised: true }), 'model');
  // Asked before the page had found out: it runs here all the same.
  assert.equal(pianoRoute({ provider: 'webgpu', promised: false }), 'model');
  assert.equal(pianoRoute({ provider: null, promised: false }), 'detector');
  // The graphics card was there when the page said so and is gone at the click.
  assert.equal(pianoRoute({ provider: null, promised: true }), 'failed');
  // After the model has failed here the page goes the other way, but not on a click made under the promise.
  assert.equal(pianoRoute({ provider: 'webgpu', promised: false, failed: true }), 'detector');
  assert.equal(pianoRoute({ provider: null, promised: false, failed: true }), 'detector');
  assert.equal(pianoRoute({ provider: 'webgpu', promised: true, failed: true }), 'failed');
  assert.equal(pianoRoute({ provider: null, promised: true, failed: true }), 'failed');
  // No case sends a recording on a click made under the promise.
  for (const provider of ['webgpu', 'wasm', null]) for (const failed of [false, true]) {
    assert.notEqual(pianoRoute({ provider, promised: true, failed }), 'detector');
  }
});

test('the page only says a piano stays here while the model can run and has not failed', () => {
  assert.equal(pianoStaysHere({ provider: 'webgpu', failed: false }), true);
  assert.equal(pianoStaysHere({ provider: null, failed: false }), false);
  // An answer that arrives after the model failed does not put the promise back.
  assert.equal(pianoStaysHere({ provider: 'webgpu', failed: true }), false);
});

test('the browsers it was checked in are Chrome\'s family and Safari', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/';
  assert.equal(pianoModelChecked(mac + '605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15'), true);
  assert.equal(pianoModelChecked(mac + '605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', undefined), true);
  // Chrome and Edge say Safari too, and are known by what only they have.
  assert.equal(pianoModelChecked(mac + '537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'), false);
  assert.equal(pianoModelChecked(mac + '537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36', { brands: [] }), true);
  assert.equal(pianoModelChecked(mac + '537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0', { brands: [] }), true);
  assert.equal(pianoModelChecked('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:147.0) Gecko/20100101 Firefox/147.0'), false);
  // Firefox and Chrome on an iPhone are Safari underneath, and a phone is ruled out anyway.
  assert.equal(pianoModelChecked('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/147.0 Mobile/15E148 Safari/605.1.15'), false);
  assert.equal(pianoModelChecked('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0 Mobile/15E148 Safari/604.1'), false);
});

test('the model\'s rows are ones the Worker takes as candidates', () => {
  const events = Array.from({ length: 40 }, (_, i) => ({ start: i * 0.75 + 0.0004, end: i * 0.75 + 0.9, pitch: 21 + i * 2, velocity: i * 3 }));
  events.push({ start: 29.9996, end: 31, pitch: 108, velocity: 127 }, { start: 29.9991, end: 29.9992, pitch: 21, velocity: 1 });
  const { rows } = pianoRows(events, 30);
  assert.equal(rows.length, 41);
  assert.deepEqual(readCandidates(rows), rows);
});

const bytes = readFileSync(new URL('../public/models/transkun/front.bin', import.meta.url));
const tables = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);

test('the front end\'s tables are six windows and 229 mel filters', () => {
  assert.equal(tables.length, 6 * 4096 + 2049 * 229);
  assert.ok(tables.every(Number.isFinite));
});

test('what the network is shown: a tone lights the mel band its pitch falls in, silence is flat', () => {
  const front = pianoFrontEnd(tables);
  const tone = Float32Array.from({ length: SEGMENT_SAMPLES }, (_, s) => 0.3 * Math.sin(2 * Math.PI * 440 * s / PIANO_SAMPLE_RATE));
  const seen = front.features([tone], 0);
  assert.equal(seen.length, FRAMES * 229 * 6);
  assert.ok(seen.every(Number.isFinite));
  const filters = tables.subarray(6 * 4096);
  const bin = Math.round(440 * 4096 / PIANO_SAMPLE_RATE);
  let expected = 0;
  for (let m = 1; m < 229; m++) if (filters[bin * 229 + m] > filters[bin * 229 + expected]) expected = m;
  for (const window of [0, 5]) {
    let loudest = 0;
    for (let m = 1; m < 229; m++) if (seen[(300 * 229 + m) * 6 + window] > seen[(300 * 229 + loudest) * 6 + window]) loudest = m;
    assert.ok(Math.abs(loudest - expected) <= 1, `window ${window}: band ${loudest}, expected ${expected}`);
  }
  const silence = pianoFrontEnd(tables).features([new Float32Array(SEGMENT_SAMPLES)], 0);
  assert.ok(silence.every(value => value === 0));
});

test('frames two segments share are computed once and come out the same', () => {
  const random = dice(3);
  const sound = Float32Array.from({ length: SEGMENT_SAMPLES + 353280 }, () => random() - 0.5);
  const first = sound.subarray(0, SEGMENT_SAMPLES), second = sound.subarray(353280);
  const front = pianoFrontEnd(tables);
  front.features([first], 0);
  const before = front.framesComputed();
  const shared = front.features([second], 1);
  assert.ok(front.framesComputed() - before < FRAMES * 0.52, 'half the frames were already there');
  assert.deepEqual(shared, pianoFrontEnd(tables).features([second], 0));
});
