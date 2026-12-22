import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CANDIDATES, STANDARD_TUNING, UPLOAD_SAMPLE_RATE, applyCorrections, candidateTable, fretOn, harmonicOn, noteName, readCandidates,
  slurred, sustained, tidyCorrections, tidyTranscription, wavSeconds,
} from './transcribe.mjs';
import { barGrid, keySignature, quantize, splitDuration, toAbc, toMidi } from './transcribe-score.mjs';
import { beamGroups, placeNotes, tabLayout, tabStep, tuningLabel } from './transcribe-tab.mjs';
import { hertzOf, pluckedString } from './transcribe-pluck.mjs';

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

// The header of a file with `data` bytes of sound, as the page writes it; `claims` overwrites single fields.
function wavHeader({ rate = UPLOAD_SAMPLE_RATE, channels = 1, bits = 16, data = 100, claims = {} } = {}) {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  [...'RIFF'].forEach((c, i) => { bytes[i] = c.charCodeAt(0); });
  [...'WAVEfmt '].forEach((c, i) => { bytes[8 + i] = c.charCodeAt(0); });
  [...'data'].forEach((c, i) => { bytes[36 + i] = c.charCodeAt(0); });
  view.setUint32(4, 36 + data, true); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, channels, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * bits / 8, true); view.setUint16(32, channels * bits / 8, true); view.setUint16(34, bits, true);
  view.setUint32(40, data, true);
  for (const [at, value] of Object.entries(claims)) (at === '32' ? view.setUint16 : view.setUint32).call(view, Number(at), value, true);
  return bytes;
}
test('only the mono 16-bit WAV the page encodes is accepted, and its length comes from its size', () => {
  const thirty = UPLOAD_SAMPLE_RATE * 2 * 30;
  assert.equal(wavSeconds(wavHeader({ data: thirty }), 44 + thirty), 30);
  assert.equal(wavSeconds(wavHeader({ rate: 44100 }), 44 + 100), null);
  assert.equal(wavSeconds(wavHeader({ channels: 2 }), 44 + 100), null);
  assert.equal(wavSeconds(new Uint8Array(44), 44), null);
  assert.equal(wavSeconds(new Uint8Array(10), 10), null);
});

test('a WAV header that does not agree with the size of the file is not one the page wrote', () => {
  assert.equal(wavSeconds(wavHeader({ data: 4800 }), 44 + 4800), 0.1);
  // More sound, or less, than the header says is there.
  assert.equal(wavSeconds(wavHeader({ data: 4800 }), 44 + 9600), null);
  assert.equal(wavSeconds(wavHeader({ data: 9600 }), 44 + 4800), null);
  assert.equal(wavSeconds(wavHeader({ data: 4801 }), 44 + 4801), null);  // half a sample
  // Each size field on its own: the whole file, the format block, the bytes a second, the bytes a sample, the sound.
  for (const [at, value] of [[4, 4800], [16, 18], [28, UPLOAD_SAMPLE_RATE], [32, 4], [40, 4000]]) {
    assert.equal(wavSeconds(wavHeader({ data: 4800, claims: { [at]: value } }), 44 + 4800), null, `the field at ${at}`);
  }
});

const answer = {
  summary: ' 去掉了一个泛音。 ', tempo_bpm: 119.64, meter_beats: 4, meter_unit: 4, key_tonic: 'Eb', key_mode: 'major', first_downbeat: 0.02,
  remove: [2, 2, 99, -1], change: [{ i: 1, pitch: 65, offset: 1.2 }, { i: 2, pitch: 70, offset: 1 }, { i: 3, pitch: 300, offset: 2 }],
  add: [{ onset: 2, offset: 2.5, pitch: 72 }, { onset: 3, offset: 2, pitch: 72 }, { onset: 1, offset: 2, pitch: 5 }],
};

test('corrections keep only what can be applied to the candidates that were sent', () => {
  const tidy = tidyCorrections(answer, rows.length);
  assert.deepEqual(tidy.remove, [2]);
  // A change to a removed row or to an impossible pitch is dropped.
  assert.deepEqual(tidy.change, [{ i: 1, pitch: 65, offset: 1.2 }]);
  assert.deepEqual(tidy.add, [{ onset: 2, offset: 2.5, pitch: 72 }]);
  // The tempo keeps one decimal: a whole beat a minute is a sixteenth out within half a minute.
  assert.equal(tidy.tempo, 119.6);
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
  // A name says flats or sharps as its signature does, or the notes are read in the wrong key.
  for (const tonic of ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']) {
    for (const minor of [false, true]) {
      const { count, name } = keySignature({ tonic, minor });
      if (name.includes('b')) assert.ok(count < 0, `${name} has ${count}`);
      if (name.includes('#')) assert.ok(count > 0, `${name} has ${count}`);
    }
  }
  assert.deepEqual([keySignature({ tonic: 'Eb', minor: true }).name, keySignature({ tonic: 'Eb', minor: true }).count], ['D#m', 6]);
});

test('E flat minor is written as D sharp minor, so its notes are read with six sharps', () => {
  const abc = toAbc([{ onset: 0, offset: 2, pitch: 63 }], { tempo: 120, meter: [4, 4], key: { tonic: 'Eb', minor: true }, instrument: 'other' });
  assert.match(abc, /K:D#m\n/);
  assert.match(abc, /\[V:1\] D16 \|\]/);  // D sharp by the signature, no accidental of its own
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

test('a note below a standard guitar is a wrong octave, unless the guitar is tuned down to it', () => {
  const sheet = { tempo: 120, meter: [4, 4], key: { tonic: 'C', minor: false }, instrument: 'guitar' };
  const low = [{ onset: 0, offset: 2, pitch: 38 }];
  assert.match(toAbc(low, sheet), /\[V:1\] D16 \|\]/);                 // raised to D3, written D4
  assert.match(toAbc(low, { ...sheet, lowest: 36 }), /\[V:1\] D,16 \|\]/);  // an open string of C G D G A D: D2, written D3
  assert.deepEqual(quantize(low, { ...sheet, lowest: 36 }).staves[0].events[0].pitches, [38]);
});

test('quantizing starts the score at the bar that holds the first note', () => {
  const layout = quantize([{ onset: 4.1, offset: 4.6, pitch: 60 }], { tempo: 120, meter: [4, 4], downbeat: 0 });
  // The bar line at 4 s, moved by less than half a sixteenth to sit under the note.
  assert.ok(Math.abs(layout.origin - 4) < 0.0625);
  assert.equal(layout.bars, 1);
});

// Eighth notes for half a minute, `late(i)` seconds off a steady 126.4 a minute.
const eighths = (late = () => 0) => Array.from({ length: 120 }, (_, i) => {
  const onset = i * 30 / 126.4 + late(i);
  return { onset, offset: onset + 0.2, pitch: 60 + i % 5 };
});
const stepsOf = (notes, tempo) => { const { starts } = barGrid(notes, { tempo, meter: [4, 4] }); return notes.map(n => starts.get(n)); };
const everyOther = Array.from({ length: 120 }, (_, i) => 2 * i);

test('the grid follows the notes when the stated tempo is a little off', () => {
  for (const tempo of [126.4, 126, 127, 125.5]) assert.deepEqual(stepsOf(eighths(), tempo), everyOther, `at ${tempo}`);
  // A player who is loose by a few hundredths of a second, and one who slows by a sixteenth over the last bars.
  assert.deepEqual(stepsOf(eighths(i => 0.02 * Math.sin(i * 1.7)), 127), everyOther);
  assert.deepEqual(stepsOf(eighths(i => i > 90 ? (i - 90) * 0.004 : 0), 127), everyOther);
});

test('a strummed chord is one stroke on one step, however its notes straddle the grid', () => {
  // Three notes 20 ms apart around the point half way between two sixteenths.
  const strum = [0.168, 0.188, 0.208].map((onset, i) => ({ onset, offset: 1, pitch: 52 + 5 * i }));
  const notes = [{ onset: 0, offset: 0.1, pitch: 40 }, ...strum, { onset: 0.5, offset: 1, pitch: 40 }];
  const { starts } = barGrid(notes, { tempo: 120, meter: [4, 4] });
  assert.equal(new Set(strum.map(n => starts.get(n))).size, 1);
  assert.deepEqual([starts.get(notes[0]), starts.get(notes.at(-1))], [0, 4]);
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

test('MIDI export writes the pedal as controller 64, and a key let go as the pedal goes down is held', () => {
  const body = pedal => [...toMidi(scale.slice(0, 1), { tempo: 120, instrument: 'piano', pedal }).slice(32)];
  // C4 on at 0; pedal down after 240 ticks (0x81 0x70); C4 off at 480; pedal up at 960.
  assert.deepEqual(body([[0.25, 1]]), [0, 0x90, 60, 80, 0x81, 0x70, 0xb0, 64, 127, 0x81, 0x70, 0x80, 60, 0, 0x83, 0x60, 0xb0, 64, 0, 0, 0xff, 0x2f, 0]);
  // On the same tick the pedal goes down first.
  assert.deepEqual(body([[0.5, 1]]), [0, 0x90, 60, 80, 0x83, 0x60, 0xb0, 64, 127, 0, 0x80, 60, 0, 0x83, 0x60, 0xb0, 64, 0, 0, 0xff, 0x2f, 0]);
  // A pedal change (up, straight back down) stays up-then-down.
  assert.deepEqual(body([[0.25, 0.75], [0.75, 1]]).slice(14, 22), [0x81, 0x70, 0xb0, 64, 0, 0, 0xb0, 64]);
});

// ── Piano pedal ────────────────────────────────────────────────────────
const described = { summary: '', tempo_bpm: 60, meter_beats: 4, meter_unit: 4, key_tonic: 'D', key_mode: 'major', first_downbeat: 0 };

test('a deep answer keeps a pedal that is in order and never overlaps, and has none when it is empty', () => {
  const tidy = tidyTranscription({ ...described, notes: [[0, 1, 60]],
    pedal: [[2, 3], [0, 1.2345], [1.1, 1.5], [5, 4], [-1, 2], ['a', 1], [40, 41], [29, 99], [7, 8, 9]] });
  assert.deepEqual(tidy.pedal, [[0, 1.5], [2, 3], [29, 35]]);
  assert.equal(tidyTranscription({ ...described, notes: [[0, 1, 60]], pedal: [] }).pedal, undefined);
  assert.equal(tidyTranscription({ ...described, notes: [[0, 1, 60]] }).pedal, undefined);
});

test('under the pedal a note rings until the pedal lifts or its key is struck again', () => {
  const notes = [
    { onset: 0, offset: 0.5, pitch: 60 },    // let go under the pedal, struck again at 1
    { onset: 0.2, offset: 0.4, pitch: 64 },  // let go before the pedal went down
    { onset: 1, offset: 1.2, pitch: 60 },    // rings until the pedal lifts
    { onset: 2.5, offset: 2.8, pitch: 67 },  // no pedal
  ];
  assert.deepEqual(sustained(notes, [[0.45, 2]]).map(note => note.offset), [1, 0.4, 2, 2.8]);
  assert.equal(notes[0].offset, 0.5);
  assert.equal(sustained(notes, []), notes);
  assert.equal(sustained(notes, undefined), notes);
});

// ── Guitar fingering ───────────────────────────────────────────────────
const capo2 = { tuning: STANDARD_TUNING, capo: 2 };

test('a fret is counted from the capo, and a string that cannot sound the pitch has none', () => {
  assert.equal(fretOn(capo2, 5, 50), 3);    // D3 on the A string: fret 5 from the nut, 3 from the capo
  assert.equal(fretOn(capo2, 1, 66), 0);    // the open first string at the capo
  assert.equal(fretOn(capo2, 1, 65), null); // behind the capo
  assert.equal(fretOn(capo2, 6, 90), null); // past the end of the neck
  assert.equal(fretOn(capo2, 7, 50), null);
});

test('a deep answer with fingering keeps each string that can sound its note, and the tuning and capo with them', () => {
  const tidy = tidyTranscription({ ...described, ...capo2, notes: [
    [0.5, 1, 62, 2, 1],     // hammer-on, second string
    [0, 1, 50, 5, 0],
    [0.25, 1, 57, 1, 0],    // A3 is below the first string: the note stays, the string goes
    [0.75, 1, 61, 2, 9],    // an unknown technique is a plain pluck
    [1, 2, 43],             // a row without fingering is still a note
    [1, 2, 66, 1],          // a half-given row is dropped
  ] });
  assert.deepEqual(tidy.tab, capo2);
  assert.deepEqual(tidy.notes, [
    { onset: 0, offset: 1, pitch: 50, source: 'kept', string: 5, fret: 3, how: 'pluck' },
    { onset: 0.25, offset: 1, pitch: 57, source: 'kept' },
    { onset: 0.5, offset: 1, pitch: 62, source: 'kept', string: 2, fret: 1, how: 'hammer' },
    { onset: 0.75, offset: 1, pitch: 61, source: 'kept', string: 2, fret: 0, how: 'pluck' },
    { onset: 1, offset: 2, pitch: 43, source: 'kept' },
  ]);
});

test('a natural harmonic is written at the fret it is touched, counted from the capo', () => {
  assert.deepEqual(harmonicOn(capo2, 1, 78), { fret: 12, artificial: false });   // an octave above the first string at the capo
  assert.deepEqual(harmonicOn(capo2, 3, 76), { fret: 7, artificial: false });    // an octave and a fifth above the third
  assert.deepEqual(harmonicOn(capo2, 6, 66), { fret: 5, artificial: false });    // two octaves above the sixth
  assert.deepEqual(harmonicOn(capo2, 6, 70), { fret: 4, artificial: false });    // and a major third more
  // Any other pitch an octave or more above a held fret: held there, touched twelve frets on.
  assert.deepEqual(harmonicOn(capo2, 1, 81), { fret: 3, artificial: true });
  assert.equal(harmonicOn(capo2, 1, 71), null);   // less than an octave above the string: no harmonic sounds there
  assert.equal(harmonicOn(capo2, 1, 91), null);   // the touch would be past the end of the neck
  assert.equal(harmonicOn(capo2, 0, 78), null);
});

test('a deep answer marks a harmonic where its string has one, and keeps a plain note where it has none', () => {
  const tidy = tidyTranscription({ ...described, ...capo2, notes: [
    [0, 1, 78, 1, 4],       // the twelfth-fret harmonic of the first string
    [0.5, 1, 76, 3, 4],     // the seventh-fret harmonic of the third: it sounds 19 semitones up, and the tab says 7
    [1, 2, 81, 1, 4],       // an artificial one over the third fret
    [1.5, 2, 71, 1, 4],     // called a harmonic, but the first string only frets that pitch
  ] });
  assert.deepEqual(tidy.notes.map(({ string, fret, how, artificial }) => ({ string, fret, how, artificial })), [
    { string: 1, fret: 12, how: 'harmonic', artificial: undefined },
    { string: 3, fret: 7, how: 'harmonic', artificial: undefined },
    { string: 1, fret: 3, how: 'harmonic', artificial: true },
    { string: 1, fret: 5, how: 'pluck', artificial: undefined },
  ]);
  // A harmonic is plucked: only a hammer-on, pull-off or slide comes from the note before.
  assert.deepEqual(['pluck', 'hammer', 'pull', 'slide', 'harmonic'].map(slurred), [false, true, true, true, false]);
  // The tab keeps the touched fret and the mark of an artificial one.
  const { events } = tabLayout(tidy.notes, { tempo: 120, meter: [4, 4], downbeat: 0 }, tidy.tab);
  assert.deepEqual(events.map(event => event.notes.map(({ fret, how, artificial }) => [fret, how, Boolean(artificial)])),
    [[[12, 'harmonic', false]], [[7, 'harmonic', false]], [[3, 'harmonic', true]], [[5, 'pluck', false]]]);
});

test('a deep answer has no tab when its tuning or capo is not a guitar\'s, or no note could be placed', () => {
  const notes = [[0, 1, 50, 5, 0]];
  for (const bad of [{ tuning: [40, 45, 50], capo: 0 }, { tuning: STANDARD_TUNING, capo: 13 }, { tuning: [40, 45, 50, 55, 59, 'E'], capo: 0 }, {}]) {
    const tidy = tidyTranscription({ ...described, ...bad, notes });
    assert.equal(tidy.tab, undefined);
    assert.deepEqual(tidy.notes, [{ onset: 0, offset: 1, pitch: 50, source: 'kept' }]);
  }
  assert.equal(tidyTranscription({ ...described, ...capo2, notes: [[0, 1, 30, 6, 0]] }).tab, undefined);
});

test('a note the model left unplaced goes on the free string with the lowest fret', () => {
  const placed = placeNotes([
    { onset: 0, offset: 1, pitch: 66, string: 1, fret: 0, how: 'pluck' },
    { onset: 0.01, offset: 1, pitch: 66 },   // the first string is taken: second string, fifth fret
    { onset: 1, offset: 2, pitch: 30 },      // below the guitar: left out
  ], capo2);
  assert.deepEqual(placed.map(n => [n.string, n.fret]), [[1, 0], [2, 5]]);
});

test('the tab lays notes out by bar with the rhythm a stem shows, and links a hammer-on to where it comes from', () => {
  const sheet = { tempo: 60, meter: [4, 4], downbeat: 0 };  // a sixteenth is 0.25 s
  const at = (step, string, fret, how = 'pluck') => ({ onset: step * 0.25, offset: step * 0.25 + 2, pitch: STANDARD_TUNING[6 - string] + 2 + fret, string, fret, how });
  const layout = tabLayout([
    at(0, 5, 3), at(0, 1, 3), at(1, 3, 0), at(2, 2, 0),              // a chord, then two more in the beat
    at(4, 6, 1), at(7, 3, 5),                                        // dotted eighth, sixteenth
    at(8, 3, 7, 'slide'), at(9, 3, 5), at(10, 3, 5),
    at(15, 2, 0), at(16, 2, 1, 'hammer'),                            // across the bar line
  ], sheet, capo2);
  assert.deepEqual([layout.bars, layout.barSteps, layout.beat], [2, 16, 4]);
  assert.deepEqual(layout.events.map(e => [e.bar, e.at, e.value]), [
    [0, 0, 1], [0, 1, 1], [0, 2, 2], [0, 4, 3], [0, 7, 1], [0, 8, 1], [0, 9, 1], [0, 10, 2], [0, 15, 1], [1, 0, 16]]);
  assert.deepEqual(layout.events[0].notes, [{ string: 1, fret: 3, how: 'pluck', from: -1 }, { string: 5, fret: 3, how: 'pluck', from: -1 }]);
  // The slide starts from the fifth fret two events back; the hammer-on from the open string in the bar before.
  assert.deepEqual(layout.events[5].notes, [{ string: 3, fret: 7, how: 'slide', from: 4 }]);
  assert.deepEqual(layout.events[9].notes, [{ string: 2, fret: 1, how: 'hammer', from: 8 }]);
  // Beams join the short notes of one beat; a short note alone in its beat gets flags, the whole note nothing.
  assert.deepEqual(beamGroups(layout), [[0, 1, 2], [3, 4], [5, 6, 7], [8]]);
});

test('a note that starts off the beat is not drawn longer than the rest of its beat', () => {
  const layout = tabLayout([{ onset: 0.25, offset: 3, pitch: 66, string: 1, fret: 0 }], { tempo: 60, meter: [4, 4], downbeat: 0 }, capo2);
  assert.deepEqual(layout.events.map(e => [e.at, e.value]), [[1, 3]]);
  assert.deepEqual(tabLayout([], { tempo: 60, meter: [4, 4], downbeat: 0 }, capo2).events, []);
});

test('the playhead is on each tab event as it sounds, and moves evenly between them', () => {
  const sheet = { tempo: 60, meter: [4, 4], downbeat: 0 };  // a sixteenth is 0.25 s
  const at = (onset, fret) => ({ onset, offset: onset + 1, pitch: 66 + fret, string: 1, fret, how: 'pluck' });
  // The second beat comes a little late and the third on time: a player, not a metronome.
  const layout = tabLayout([at(0.5, 0), at(1.56, 2), at(2.5, 3)], sheet, capo2);
  assert.deepEqual(layout.events.map(e => [e.at, e.time]), [[2, 0.5], [6, 1.56], [10, 2.5]]);
  const where = time => Math.round(tabStep(layout, time) * 1000) / 1000;
  assert.deepEqual([0.5, 1.56, 2.5].map(where), [2, 6, 10]);
  assert.equal(where(1.03), 4);
  // Before the first note and after the last it keeps the tab's own tempo, and stays on the page.
  const step = layout.step;
  assert.ok(Math.abs(tabStep(layout, 0.5 - step) - 1) < 1e-9 && Math.abs(tabStep(layout, 2.5 + 2 * step) - 12) < 1e-9);
  assert.equal(tabStep(layout, -5), 0);
  assert.equal(tabStep(layout, 60), 16);
  assert.equal(tabStep(tabLayout([], sheet, capo2), 1), 0);
});

test('a plucked string is on pitch, starts at full level and dies away', () => {
  const rate = 44100;
  // The period by autocorrelation, to a fraction of a sample.
  const period = (samples, guess) => {
    const from = rate / 10, size = 8192, score = [];
    for (let lag = Math.floor(guess * 0.95); lag <= Math.ceil(guess * 1.05); lag++) {
      let sum = 0;
      for (let i = 0; i < size; i++) sum += samples[from + i] * samples[from + i + lag];
      score[lag] = sum;
    }
    const best = score.reduce((top, value, lag) => (value > score[top] ? lag : top), Math.floor(guess * 0.95));
    return best + (score[best - 1] - score[best + 1]) / (2 * (score[best - 1] - 2 * score[best] + score[best + 1]));
  };
  const level = (samples, from, to) => Math.sqrt(samples.slice(from * rate, to * rate).reduce((sum, v) => sum + v * v, 0) / ((to - from) * rate));
  for (const pitch of [40, 57, 64, 76, 88]) {
    const { samples, tune } = pluckedString(pitch, rate);
    const cents = 1200 * Math.log2(rate / period(samples, rate / hertzOf(pitch)) * tune / hertzOf(pitch));
    assert.ok(Math.abs(cents) < 2, `pitch ${pitch} is ${cents.toFixed(2)} cents off`);
    assert.ok(Math.abs(samples.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0) - 1) < 1e-6);
    assert.ok(level(samples, 0, 0.1) > 0.2 && level(samples, 1.5, 2) < level(samples, 0, 0.1) / 4);
    assert.equal(Math.abs(samples.at(-1)), 0);
  }
  assert.deepEqual(pluckedString(64, rate).samples, pluckedString(64, rate).samples);
});

test('the tuning is named when it is standard and spelled out when it is not', () => {
  assert.equal(tuningLabel(STANDARD_TUNING), '标准调弦');
  assert.equal(tuningLabel([38, 45, 50, 54, 57, 62]), '调弦 D A D F♯ A D');
});
