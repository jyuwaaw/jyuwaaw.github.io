import test from 'node:test';
import assert from 'node:assert/strict';
import { jianpu, jianpuPitch, jianpuBase, jianpuGroup } from './transcribe-jianpu.mjs';

const C = { tonic: 0, base: 60, minor: false };
const write = (notes, extra = {}) => jianpu(notes, { barSteps: 16, group: 4, from: 0, to: 16, keyAt: () => C, ...extra });
// One symbol as text: the number with its accidental, _ for each line under it, . for a dot, ~ when tied to the one before.
const text = symbols => symbols.map(s => (s.kind === 'dash' ? '-' : s.kind === 'dot' ? '.' : (s.tied ? '~' : '') + s.accidental + s.digit + '_'.repeat(s.lines) + (s.dotted ? '.' : ''))).join(' ');

test('degrees are counted from the tonic, with octave dots', () => {
  assert.deepEqual(jianpuPitch(60, 0, 60), { digit: 1, accidental: 0, octave: 0 });
  assert.deepEqual(jianpuPitch(59, 0, 60), { digit: 7, accidental: 0, octave: -1 });
  assert.deepEqual(jianpuPitch(74, 0, 60), { digit: 2, accidental: 0, octave: 1 });
  assert.deepEqual(jianpuPitch(68, 8, 68), { digit: 1, accidental: 0, octave: 0 });   // 1 = A♭
  assert.deepEqual(jianpuPitch(66, 0, 60), { digit: 4, accidental: 1, octave: 0 });
  assert.deepEqual(jianpuPitch(70, 0, 60), { digit: 7, accidental: -1, octave: 0 });
});

test('a minor key is written from its relative major, its raised seventh as a sharp 5', () => {
  assert.deepEqual(jianpuPitch(68, 0, 60, true), { digit: 5, accidental: 1, octave: 0 });
  assert.deepEqual(jianpuPitch(68, 0, 60, false), { digit: 6, accidental: -1, octave: 0 });
});

test('the plain octave is the one most of the notes are in', () => {
  assert.equal(jianpuBase([60, 62, 64, 72], 0), 60);
  assert.equal(jianpuBase([55, 57, 59, 60], 0), 48);
  assert.equal(jianpuBase([68, 70, 72, 75, 66], 8), 68);
  assert.equal(jianpuBase([], 0), 60);
});

test('beats are quarter notes, or three eighths in compound time', () => {
  assert.equal(jianpuGroup([4, 4]), 4); assert.equal(jianpuGroup([3, 4]), 4);
  assert.equal(jianpuGroup([6, 8]), 6); assert.equal(jianpuGroup([12, 8]), 6);
});

test('quarter notes are plain numbers, and silence is a 0 on every beat', () => {
  assert.equal(text(write([{ step: 0, len: 4, pitch: 60 }, { step: 4, len: 4, pitch: 64 }])), '1 3 0 0');
});

test('a longer note is held with dashes; a dotted quarter takes a dot', () => {
  assert.equal(text(write([{ step: 0, len: 16, pitch: 67 }])), '5 - - -');
  assert.equal(text(write([{ step: 0, len: 6, pitch: 67 }, { step: 6, len: 2, pitch: 64 }, { step: 8, len: 8, pitch: 62 }])), '5 . 3_ 2 -');
});

test('eighths and sixteenths get one and two lines, a dotted eighth a line and a dot', () => {
  assert.equal(text(write([{ step: 0, len: 2, pitch: 60 }, { step: 2, len: 1, pitch: 62 }, { step: 3, len: 1, pitch: 64 },
    { step: 4, len: 3, pitch: 65 }, { step: 7, len: 1, pitch: 67 }, { step: 9, len: 2, pitch: 69 }])), '1_ 2__ 3__ 4_. 5__ 0__ 6_ 0__ 0');
});

test('a note that starts off the beat is tied over, not dashed; then it can be held', () => {
  assert.equal(text(write([{ step: 2, len: 10, pitch: 60 }])), '0_ 1_ ~1 - 0');
  assert.equal(text(write([{ step: 0, len: 10, pitch: 60 }])), '1 - ~1_ 0_ 0');
});

test('a note held over a bar line is written again and tied', () => {
  const symbols = write([{ step: 12, len: 12, pitch: 60, id: 7 }], { to: 32 });
  assert.equal(text(symbols), '0 0 0 1 ~1 - 0 0');
  assert.deepEqual(symbols.filter(s => s.id === 7).map(s => [s.bar, s.start]), [[0, 12], [1, 12], [1, 12]]);
});

test('an accidental is marked each time, and cancelled when the plain note comes back in the bar', () => {
  const symbols = write([{ step: 0, len: 4, pitch: 66 }, { step: 4, len: 4, pitch: 65 }, { step: 8, len: 4, pitch: 65 }, { step: 16, len: 4, pitch: 65 }], { to: 32 });
  assert.equal(text(symbols), '#4 n4 4 0 4 0 0 0');
});

test('overlapping notes are cut at the next one, and every step is covered once', () => {
  const symbols = write([{ step: 0, len: 8, pitch: 60 }, { step: 4, len: 4, pitch: 62 }]);
  assert.equal(text(symbols), '1 2 0 0');
  assert.equal(symbols.reduce((sum, s) => sum + s.len, 0), 16);
});

test('the key can change from one bar to the next', () => {
  const keyAt = bar => (bar ? { tonic: 2, base: 62, minor: false } : C);
  assert.equal(text(write([{ step: 0, len: 4, pitch: 62 }, { step: 16, len: 4, pitch: 62 }], { to: 32, keyAt })), '2 0 0 0 1 0 0 0');
});

test('compound time: a dotted quarter is one beat, eighths group in threes', () => {
  const symbols = jianpu([{ step: 0, len: 6, pitch: 60 }, { step: 6, len: 2, pitch: 62 }, { step: 8, len: 4, pitch: 64 }], { barSteps: 12, group: 6, from: 0, to: 12, keyAt: () => C });
  assert.equal(text(symbols), '1. 2_ 3');
});
