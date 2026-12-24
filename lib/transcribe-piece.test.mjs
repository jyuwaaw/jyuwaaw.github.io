import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CANDIDATES, MAX_SECONDS } from './transcribe.mjs';
import { PIECE_MAX_SECONDS, pieceData, pieceSheet, pieceWindow } from './transcribe-piece.mjs';

const rows = [[2.5, 3, 60, 0.8], [3, 3.4, 64, 0.6], [40, 41, 67, 0.7], [100, 101.5, 72, 0.9]];

test('a whole piece is shown with its notes ringing under the pedal, on a guessed sheet until it is named', () => {
  const data = pieceData({ key: 'my-1', title: 'étude', seconds: 120.0004, rows, pedal: [[2.8, 5]] });
  assert.deepEqual([data.kind, data.own, data.named, data.seconds, data.tempo, data.meter], ['piano', true, false, 120, 100, '4/4']);
  assert.deepEqual(data.sheet, { tempo: 100, meter: [4, 4], key: { tonic: 'C', minor: false }, downbeat: 2.5 });
  // The first two are let go while the pedal is down, so they ring until it comes up; the others are as played.
  assert.deepEqual(data.notes, [{ onset: 2.5, offset: 5, pitch: 60 }, { onset: 3, offset: 5, pitch: 64 }, { onset: 40, offset: 41, pitch: 67 }, { onset: 100, offset: 101.5, pitch: 72 }]);
  assert.match(data.sub, /没有上传/);
  const named = pieceData({ key: 'my-1', title: 'étude', seconds: 120, rows, pedal: [], sheet: { tempo: 72, meter: [3, 4], key: { tonic: 'A', minor: true }, downbeat: 2.6 } });
  assert.deepEqual([named.named, named.tempo, named.meter, named.sheet.downbeat], [true, 72, '3/4', 2.6]);
  assert.doesNotMatch(named.sub, /没有上传/);
});

test('the half minute sent for the tempo and key starts just before the first note, in its own time', () => {
  const { from, span, rows: sent } = pieceWindow(rows, 120);
  assert.deepEqual([from, span], [1.5, MAX_SECONDS]);
  assert.deepEqual(sent, [[1, 1.5, 60, 0.8], [1.5, 1.9, 64, 0.6]]);
  // A piece that begins at once, a short one, and one whose first note is near its end.
  assert.equal(pieceWindow([[0.2, 1, 60, 1]], 120).from, 0);
  assert.deepEqual(pieceWindow([[0.2, 1, 60, 1]], 12), { from: 0, span: 12, rows: [[0.2, 1, 60, 1]] });
  assert.equal(pieceWindow([[110, 111, 60, 1]], 120).from, 90);
  // A note that outlasts the window ends with it, and never before it began.
  assert.deepEqual(pieceWindow([[1, 2, 60, 1], [29.9, 50, 62, 1], [29.995, 50, 64, 1]], 120).rows, [[1, 2, 60, 1], [29.9, 30, 62, 1]]);
});

test('a dense opening sends only as many rows as the route takes, the strongest, in time order', () => {
  const dense = Array.from({ length: MAX_CANDIDATES + 50 }, (_, i) => [1 + i * 0.02, 1.5 + i * 0.02, 60 + (i % 12), i < 50 ? 0.01 : 0.5]);
  const sent = pieceWindow(dense, 300).rows;
  assert.equal(sent.length, MAX_CANDIDATES);
  assert.ok(sent.every((row, i) => row[3] === 0.5 && (i === 0 || row[0] >= sent[i - 1][0])));
});

test('the sheet heard in the window is in the piece\'s time', () => {
  assert.deepEqual(pieceSheet({ tempo: 72, meter: [3, 4], key: { tonic: 'A', minor: true }, downbeat: 1.1, summary: 'x' }, 1.5),
    { tempo: 72, meter: [3, 4], key: { tonic: 'A', minor: true }, downbeat: 2.6 });
  assert.ok(PIECE_MAX_SECONDS >= 300);
});
