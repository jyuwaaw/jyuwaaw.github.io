import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CANDIDATES, UPLOAD_SAMPLE_RATE, applyCorrections, candidateTable, noteName, readCandidates, tidyCorrections, wavSeconds,
} from './transcribe.mjs';
import { keySignature, quantize, splitDuration, toAbc, toMidi } from './transcribe-score.mjs';

const rows = [[0, 0.5, 60, 0.9], [0.5, 1, 64, 0.8], [0.5, 0.7, 76, 0.2], [1, 2, 67, 0.7]];

test('candidate rows are validated and sorted, and anything malformed rejects the whole request', () => {
  assert.deepEqual(readCandidates([[0.5, 1, 64, 0.8], [0, 0.5, 60, 0.9]]), [[0, 0.5, 60, 0.9], [0.5, 1, 64, 0.8]]);
  for (const bad of [null, [], [[0, 0.5, 60]], [[0, 0.5, 200, 1]], [[1, 0.5, 60, 1]], [[-1, 0.5, 60, 1]], [[0, 0.5, 60.5, 1]],
    [[0, 0.5, '60', 1]], [[400, 401, 60, 1]], Array(MAX_CANDIDATES + 1).fill([0, 1, 60, 1])]) {
    assert.equal(readCandidates(bad), null);
  }
});

test('the candidate table names each row by its index', () => {
  assert.equal(candidateTable(rows.slice(0, 2)), 'i onset offset midi name strength\n0 0.000 0.500 60 C4 0.90\n1 0.500 1.000 64 E4 0.80');
  assert.equal(noteName(21), 'A0');
  assert.equal(noteName(63), 'Eb4');
});

function wavHeader({ rate = UPLOAD_SAMPLE_RATE, channels = 1, bits = 16 } = {}) {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  [...'RIFF'].forEach((c, i) => { bytes[i] = c.charCodeAt(0); });
  [...'WAVEfmt '].forEach((c, i) => { bytes[8 + i] = c.charCodeAt(0); });
  [...'data'].forEach((c, i) => { bytes[36 + i] = c.charCodeAt(0); });
  view.setUint16(20, 1, true); view.setUint16(22, channels, true); view.setUint32(24, rate, true); view.setUint16(34, bits, true);
  return bytes;
}
test('only the mono 16-bit WAV the page encodes is accepted, and its length comes from its size', () => {
  assert.equal(wavSeconds(wavHeader(), 44 + UPLOAD_SAMPLE_RATE * 2 * 30), 30);
  assert.equal(wavSeconds(wavHeader({ rate: 44100 }), 44 + 100), null);
  assert.equal(wavSeconds(wavHeader({ channels: 2 }), 44 + 100), null);
  assert.equal(wavSeconds(new Uint8Array(44), 44), null);
  assert.equal(wavSeconds(new Uint8Array(10), 10), null);
});

const answer = {
  summary: ' 去掉了一个泛音。 ', tempo_bpm: 119.6, meter_beats: 4, meter_unit: 4, key_tonic: 'Eb', key_mode: 'major', first_downbeat: 0.02,
  remove: [2, 2, 99, -1], change: [{ i: 1, pitch: 65, offset: 1.2 }, { i: 2, pitch: 70, offset: 1 }, { i: 3, pitch: 300, offset: 2 }],
  add: [{ onset: 2, offset: 2.5, pitch: 72 }, { onset: 3, offset: 2, pitch: 72 }, { onset: 1, offset: 2, pitch: 5 }],
};

test('corrections keep only what can be applied to the candidates that were sent', () => {
  const tidy = tidyCorrections(answer, rows.length);
  assert.deepEqual(tidy.remove, [2]);
  // A change to a removed row or to an impossible pitch is dropped.
  assert.deepEqual(tidy.change, [{ i: 1, pitch: 65, offset: 1.2 }]);
  assert.deepEqual(tidy.add, [{ onset: 2, offset: 2.5, pitch: 72 }]);
  assert.equal(tidy.tempo, 120);
  assert.deepEqual(tidy.meter, [4, 4]);
  assert.deepEqual(tidy.key, { tonic: 'Eb', minor: false });
  assert.equal(tidy.summary, '去掉了一个泛音。');
});

test('a model answer with nonsense fields still yields a drawable result', () => {
  const tidy = tidyCorrections({ tempo_bpm: 'fast', meter_beats: 11, meter_unit: 3, key_tonic: 'H', first_downbeat: -4 }, 4);
  assert.deepEqual([tidy.tempo, tidy.meter, tidy.key, tidy.downbeat], [100, [4, 4], { tonic: 'C', minor: false }, 0]);
  assert.deepEqual([tidy.remove, tidy.change, tidy.add], [[], [], []]);
});

test('applying corrections removes, repitches and adds, and keeps the detector onsets', () => {
  const notes = applyCorrections(rows, tidyCorrections(answer, rows.length));
  assert.deepEqual(notes, [
    { onset: 0, offset: 0.5, pitch: 60, source: 'kept' },
    { onset: 0.5, offset: 1.2, pitch: 65, source: 'repitched' },
    { onset: 1, offset: 2, pitch: 67, source: 'kept' },
    { onset: 2, offset: 2.5, pitch: 72, source: 'added' },
  ]);
});

test('key signatures: majors, relative minors, and sharp-side minor names', () => {
  assert.deepEqual(keySignature({ tonic: 'Eb', minor: false }), { count: -3, altered: { B: -1, E: -1, A: -1 }, name: 'Eb' });
  assert.equal(keySignature({ tonic: 'C', minor: true }).count, -3);
  assert.equal(keySignature({ tonic: 'A', minor: true }).count, 0);
  assert.deepEqual([keySignature({ tonic: 'Db', minor: true }).name, keySignature({ tonic: 'Db', minor: true }).count], ['C#m', 4]);
  assert.equal(keySignature({ tonic: 'F#', minor: false }).count, 6);
});

test('durations split into glyphs that start on a sensible grid position', () => {
  assert.deepEqual(splitDuration(0, 16), [16]);
  assert.deepEqual(splitDuration(0, 5), [4, 1]);
  assert.deepEqual(splitDuration(2, 8), [6, 2]);   // a half note may not start off the beat
  assert.deepEqual(splitDuration(1, 4), [3, 1]);
  assert.deepEqual(splitDuration(0, 7), [6, 1]);
});

const quarter = 0.5;  // 120 bpm
const scale = [60, 62, 64, 65, 67, 69, 71, 72].map((pitch, i) => ({ onset: i * quarter, offset: (i + 1) * quarter, pitch }));

test('a C major scale in quarters becomes two bars of ABC', () => {
  const abc = toAbc(scale, { tempo: 120, meter: [4, 4], key: { tonic: 'C', minor: false }, instrument: 'other' });
  assert.match(abc, /^X:1\nM:4\/4\nL:1\/16\nQ:1\/4=120\nK:C\nV:1 clef=treble\n/);
  assert.match(abc, /\[V:1\] C4 D4 E4 F4 \| G4 A4 B4 c4 \|\]\n$/);
});

test('accidentals follow the key and are not repeated inside a bar', () => {
  // In Eb major: Eb and Bb need no sign, E natural does, and only once per bar.
  const notes = [63, 64, 64, 70].map((pitch, i) => ({ onset: i * quarter, offset: (i + 1) * quarter, pitch }));
  const abc = toAbc(notes, { tempo: 120, meter: [4, 4], key: { tonic: 'Eb', minor: false } });
  assert.match(abc, /\[V:1\] E4 =E4 E4 B4 \|\]/);
});

test('notes are placed against the downbeat, with rests before a late entry and ties across the bar line', () => {
  // First bar line at 1 s; a note from beat 4 of bar 1 lasting a half note.
  const abc = toAbc([{ onset: 2.5, offset: 3.5, pitch: 67 }], { tempo: 120, meter: [4, 4], key: { tonic: 'C', minor: false }, downbeat: 1 });
  assert.match(abc, /\[V:1\] z12 G4- \| G4 z12 \|\]/);
});

test('piano splits at middle C onto two staves; guitar is written an octave up', () => {
  const chord = [48, 64, 67].map(pitch => ({ onset: 0, offset: 2, pitch }));
  const piano = toAbc(chord, { tempo: 120, meter: [4, 4], key: { tonic: 'C', minor: false }, instrument: 'piano' });
  assert.match(piano, /%%score \{1 2\}\nV:1 clef=treble\nV:2 clef=bass\n\[V:1\] \[EG\]16 \|\]\n\[V:2\] C,16 \|\]/);
  const guitar = toAbc([{ onset: 0, offset: 2, pitch: 40 }], { tempo: 120, meter: [4, 4], key: { tonic: 'C', minor: false }, instrument: 'guitar' });
  assert.match(guitar, /\[V:1\] E,16 \|\]/);  // sounding E2, written E3
});

test('quantizing starts the score at the bar that holds the first note', () => {
  const layout = quantize([{ onset: 4.1, offset: 4.6, pitch: 60 }], { tempo: 120, meter: [4, 4], downbeat: 0 });
  assert.equal(layout.origin, 4);
  assert.equal(layout.bars, 1);
});

test('MIDI export is a type-0 file at the given tempo with one on and one off per note', () => {
  const midi = toMidi(scale.slice(0, 2), { tempo: 120, instrument: 'guitar' });
  assert.equal(String.fromCharCode(...midi.slice(0, 4)), 'MThd');
  assert.deepEqual([...midi.slice(8, 14)], [0, 0, 0, 1, 1, 0xe0]);
  assert.equal(String.fromCharCode(...midi.slice(14, 18)), 'MTrk');
  const body = [...midi.slice(22)];
  assert.deepEqual(body.slice(0, 10), [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xc0, 25]);
  // C4 on at 0, off after 480 ticks (0x83 0x60), then D4 on with no delay.
  assert.deepEqual(body.slice(10, 23), [0, 0x90, 60, 80, 0x83, 0x60, 0x80, 60, 0, 0, 0x90, 62, 80]);
  assert.deepEqual(body.slice(-4), [0, 0xff, 0x2f, 0]);
});
