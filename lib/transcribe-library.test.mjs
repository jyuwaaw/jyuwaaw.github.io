import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MAX_PITCH, MIN_PITCH, STANDARD_TUNING } from './transcribe.mjs';
import { clock, excerptOf, pieceFile, pieceResult, pieces } from './transcribe-library.mjs';

const fileOf = piece => JSON.parse(readFileSync(new URL('../public' + pieceFile(piece.slug), import.meta.url), 'utf8'));

test('every piece in the library has a file that matches its line', () => {
  assert.equal(new Set(pieces.map(piece => piece.slug)).size, pieces.length);
  for (const piece of pieces) {
    const data = fileOf(piece);
    assert.equal(data.notes.length, piece.notes, piece.slug);
    assert.equal(data.seconds, piece.seconds, piece.slug);
    assert.match(piece.source, /^https:\/\//, piece.slug);
    assert.ok(piece.title && piece.credit && piece.route, piece.slug);
    assert.equal(Boolean(data.tab), piece.instrument === 'guitar', piece.slug);
  }
});

test('the notes of every piece are in order, inside the piece and on the keyboard', () => {
  for (const piece of pieces) {
    const { notes, seconds, sheet } = fileOf(piece);
    notes.forEach(([onset, offset, pitch], i) => {
      assert.ok(onset >= 0 && onset < seconds && offset > onset, `${piece.slug} note ${i}`);
      assert.ok(Number.isInteger(pitch) && pitch >= MIN_PITCH && pitch <= MAX_PITCH, `${piece.slug} note ${i}`);
      if (i) assert.ok(onset >= notes[i - 1][0], `${piece.slug} note ${i}`);
    });
    assert.ok(sheet.tempo >= 30 && sheet.tempo <= 300 && sheet.downbeat >= 0 && sheet.downbeat < seconds, piece.slug);
  }
});

test('a guitar piece comes out with a fret for every note', () => {
  for (const piece of pieces.filter(piece => piece.instrument === 'guitar')) {
    const result = pieceResult(piece, fileOf(piece));
    assert.ok(result.tab, piece.slug);
    assert.ok(result.notes.every(note => note.string >= 1 && note.string <= 6 && Number.isInteger(note.fret)), piece.slug);
  }
});

test('a piece becomes a result the page can show', () => {
  const data = { seconds: 4, sheet: { tempo: 120, meter: [4, 4], key: { tonic: 'A', minor: true }, downbeat: 0 },
    tab: { tuning: STANDARD_TUNING, capo: 2 }, notes: [[0, 1, 47, 5, 0], [0.5, 2, 78, 1, 4], [1, 2, 30, 6, 0]] };
  const result = pieceResult({ title: 'A', instrument: 'guitar' }, data);
  assert.deepEqual(result.notes[0], { onset: 0, offset: 1, pitch: 47, source: 'kept', string: 5, fret: 0, how: 'pluck' });
  // A harmonic twelve frets above the capo; a note below its string stays, without a place on the tab.
  assert.deepEqual(result.notes[1], { onset: 0.5, offset: 2, pitch: 78, source: 'kept', string: 1, fret: 12, how: 'harmonic' });
  assert.deepEqual(result.notes[2], { onset: 1, offset: 2, pitch: 30, source: 'kept' });
  assert.equal(result.stage, 'deep');
  assert.equal(result.pedal, null);
  const piano = pieceResult({ title: 'B', instrument: 'piano' }, { seconds: 2, sheet: data.sheet, pedal: [[0, 1]], notes: [[0, 1, 60]] });
  assert.equal(piano.tab, null);
  assert.deepEqual(piano.pedal, [[0, 1]]);
});

test('an excerpt starts at zero, keeps its bar lines and lets its last notes ring', () => {
  const data = { seconds: 20, sheet: { tempo: 120, meter: [4, 4], key: { tonic: 'C', minor: false }, downbeat: 0.5 },
    pedal: [[3, 9], [15, 16]], notes: [[0.5, 1, 60], [8.4, 9, 62], [8.5, 12.5, 64, 2, 0], [11, 30, 65], [12.4, 12.6, 67], [12.5, 13, 69]] };
  const part = excerptOf(data, 8.4, 12.45);
  assert.equal(part.seconds, 5.05);
  assert.deepEqual(part.notes, [[0, 0.6, 62], [0.1, 4.1, 64, 2, 0], [2.6, 5.05, 65], [4, 4.2, 67]]);
  // Bars are two seconds long: the lines at 8.5 and 10.5 are the ones inside.
  assert.equal(part.sheet.downbeat, 0.1);
  assert.deepEqual(part.pedal, [[0, 0.6]]);
  assert.equal(excerptOf(data, 8.4, 12.45, { barLine: 9, tail: 0 }).sheet.downbeat, 0.6);
  assert.equal(excerptOf(data, 16.5, 18).pedal, undefined);
});

test('clock', () => {
  assert.equal(clock(342), '5:42');
  assert.equal(clock(31.62), '0:31');
});
