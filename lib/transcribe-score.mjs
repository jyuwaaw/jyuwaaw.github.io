// Notes in seconds -> something a musician can read or load: an ABC score
// (drawn by abcjs on the page) and a Standard MIDI File. Deliberately a draft
// engraver: one voice per staff, a sixteenth-note grid, no tuplets.

const STEPS_PER_QUARTER = 4;
// Note values a single glyph can show, in sixteenths, longest first, with the
// grid position each may start on (a half note starts on a beat, and so on).
const VALUES = [[16, 16], [12, 4], [8, 4], [6, 2], [4, 2], [3, 1], [2, 1], [1, 1]];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
// Sharps (+) or flats (−) in the signature of each major key.
const MAJOR_SIGNATURE = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1 };
const TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
// Minor keys that are written with sharps take the enharmonic name.
const MINOR_NAME = { Db: 'C#', Ab: 'G#' };

export function keySignature({ tonic, minor }) {
  const relativeMajor = minor ? TONICS[(TONICS.indexOf(tonic) + 3) % 12] : tonic;
  const count = MAJOR_SIGNATURE[relativeMajor] ?? 0;
  const altered = {};
  (count > 0 ? SHARP_ORDER : FLAT_ORDER).slice(0, Math.abs(count)).forEach(letter => { altered[letter] = Math.sign(count); });
  return { count, altered, name: minor ? (MINOR_NAME[tonic] || tonic) + 'm' : tonic };
}

// How each pitch class is written in this key: scale notes as the signature
// has them, the other five as sharps in sharp keys and flats in flat keys.
function spelling(signature) {
  const table = new Array(12).fill(null);
  for (const letter of LETTERS) {
    const accidental = signature.altered[letter] || 0;
    table[(NATURAL[letter] + accidental + 12) % 12] = { letter, accidental };
  }
  // With no signature: C#, Eb, F#, G#, Bb, the usual names in C major and A minor.
  const neutral = { 1: 1, 3: -1, 6: 1, 8: 1, 10: -1 };
  for (let pc = 0; pc < 12; pc++) {
    if (table[pc]) continue;
    // A white key the signature has altered (F in D major) is that letter with a natural sign.
    const white = LETTERS.find(letter => NATURAL[letter] === pc);
    if (white) { table[pc] = { letter: white, accidental: 0 }; continue; }
    const accidental = Math.sign(signature.count) || neutral[pc];
    table[pc] = { letter: LETTERS.find(letter => NATURAL[letter] + accidental === pc), accidental };
  }
  return table;
}

function abcPitch(letter, octave) {
  // ABC: C = C4 (middle C), c = C5, c' = C6, C, = C3.
  if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5);
  return letter + ','.repeat(4 - octave);
}

// Splits `length` sixteenths starting at `position` in the bar into glyphs.
export function splitDuration(position, length) {
  const parts = [];
  while (length > 0) {
    const [value] = VALUES.find(([v, grid]) => v <= length && position % grid === 0);
    parts.push(value); position += value; length -= value;
  }
  return parts;
}

// Seconds -> grid. Returns the staff layout and, per staff, events
// { start, length, pitches } in sixteenths from the first bar line shown.
export function quantize(notes, { tempo, meter, downbeat = 0, instrument = 'other' }) {
  const step = 60 / tempo / STEPS_PER_QUARTER;
  const barSteps = meter[0] * (16 / meter[1]);
  const barSeconds = barSteps * step;
  const first = Math.min(...notes.map(n => n.onset));
  // Slide the bar line grid so bar 1 is the bar that holds the first note.
  const origin = downbeat + Math.floor((first - downbeat) / barSeconds + 1e-6) * barSeconds;
  const guitar = instrument === 'guitar';
  const grid = notes.map(n => {
    const start = Math.max(0, Math.round((n.onset - origin) / step));
    let pitch = n.pitch;
    // Standard tuning bottoms out at E2; lower detections are sub-harmonics.
    if (guitar) while (pitch < 40) pitch += 12;
    return { start, end: Math.max(start + 1, Math.round((n.offset - origin) / step)), pitch };
  });
  const piano = instrument === 'piano';
  const median = [...grid].sort((a, b) => a.pitch - b.pitch)[Math.floor(grid.length / 2)].pitch;
  const staves = piano
    ? [{ clef: 'treble', notes: grid.filter(n => n.pitch >= 60) }, { clef: 'bass', notes: grid.filter(n => n.pitch < 60) }]
    // Guitar is written an octave above where it sounds, in treble clef.
    : [{ clef: guitar || median >= 57 ? 'treble' : 'bass', notes: grid, shift: guitar ? 12 : 0 }];
  // Room for the last notes to finish, but a final chord left ringing does not add bars of ties.
  const lastEnd = Math.max(...grid.map(n => Math.min(n.end, n.start + barSteps)));
  const bars = Math.max(1, Math.ceil(lastEnd / barSteps));
  return {
    barSteps, bars, origin, step,
    staves: staves.map(staff => ({ clef: staff.clef, shift: staff.shift || 0, events: chordify(staff.notes, bars * barSteps) })),
  };
}

// One voice: notes that start together are a chord, and a chord ends when the
// next one starts. Sustained notes under a moving line are cut, which is the
// price of a single voice.
function chordify(notes, totalSteps) {
  const byStart = new Map();
  for (const n of notes) {
    const chord = byStart.get(n.start) || byStart.set(n.start, new Map()).get(n.start);
    chord.set(n.pitch, Math.max(chord.get(n.pitch) || 0, n.end));
  }
  const starts = [...byStart.keys()].sort((a, b) => a - b);
  return starts.map((start, i) => {
    const chord = byStart.get(start);
    const gap = (i + 1 < starts.length ? starts[i + 1] : totalSteps) - start;
    let length = Math.min(Math.max(...chord.values()) - start, gap);
    // A sixteenth rest before the next note is noise in a draft: let the note ring.
    if (gap - length <= 1 || (i + 1 === starts.length && length >= 4)) length = Math.min(gap, Math.max(length, 1));
    return { start, length: Math.max(1, length), pitches: [...chord.keys()].sort((a, b) => a - b) };
  });
}

function staffToBars(staff, layout, table, signature, meter) {
  const { barSteps, bars } = layout;
  // Beams break at each beat: every quarter, or every dotted quarter in 6/8, 9/8, 12/8.
  const beat = meter[1] === 8 && meter[0] % 3 === 0 ? 6 : 16 / meter[1] >= 4 ? 4 : 16 / meter[1];
  const out = Array.from({ length: bars }, () => ({ text: '', filled: 0, accidentals: new Map() }));
  const emit = (position, length, pitches) => {
    while (length > 0) {
      const bar = out[Math.floor(position / barSteps)];
      if (!bar) return;
      const inBar = position % barSteps;
      const here = Math.min(length, barSteps - inBar);
      const parts = splitDuration(inBar, here);
      let at = inBar;
      parts.forEach((value, k) => {
        if (at % beat === 0 && bar.text) bar.text += ' ';
        const last = k === parts.length - 1 && here === length;
        bar.text += glyph(pitches, value, bar, table, signature, staff.shift) + (pitches && !last ? '-' : '');
        at += value;
      });
      bar.filled = inBar + here;
      position += here; length -= here;
    }
  };
  let cursor = 0;
  for (const event of staff.events) {
    if (event.start > cursor) emit(cursor, event.start - cursor, null);
    emit(event.start, event.length, event.pitches);
    cursor = event.start + event.length;
  }
  if (cursor < bars * barSteps) emit(cursor, bars * barSteps - cursor, null);
  return out.map(bar => bar.text);
}

function glyph(pitches, value, bar, table, signature, shift) {
  const length = value === 1 ? '' : String(value);
  if (!pitches) return 'z' + length;
  const written = pitches.map(pitch => {
    const midi = pitch + shift;
    const { letter, accidental } = table[((midi % 12) + 12) % 12];
    const octave = Math.floor((midi - accidental) / 12) - 1;
    const slot = letter + octave;
    // An accidental holds until the bar line, so only write one when it changes.
    const current = bar.accidentals.has(slot) ? bar.accidentals.get(slot) : (signature.altered[letter] || 0);
    let mark = '';
    if (current !== accidental) { mark = accidental === 1 ? '^' : accidental === -1 ? '_' : '='; bar.accidentals.set(slot, accidental); }
    return mark + abcPitch(letter, octave);
  });
  return (written.length > 1 ? '[' + written.join('') + ']' : written[0]) + length;
}

const BARS_PER_LINE = 4;

// notes: [{ onset, offset, pitch }] in seconds and MIDI numbers.
export function toAbc(notes, { tempo, meter, key, downbeat = 0, instrument = 'other', title = '' }) {
  if (!notes.length) return '';
  const signature = keySignature(key);
  const table = spelling(signature);
  const layout = quantize(notes, { tempo, meter, downbeat, instrument });
  const staves = layout.staves.map(staff => ({ clef: staff.clef, bars: staffToBars(staff, layout, table, signature, meter) }));
  const head = ['X:1', title ? 'T:' + title.replace(/[\r\n%]/g, ' ') : null, `M:${meter[0]}/${meter[1]}`, 'L:1/16',
    `Q:1/4=${tempo}`, `K:${signature.name}`].filter(Boolean);
  if (staves.length > 1) head.push('%%score {1 2}');
  staves.forEach((staff, v) => head.push(`V:${v + 1} clef=${staff.clef}`));
  const body = [];
  for (let from = 0; from < layout.bars; from += BARS_PER_LINE) {
    staves.forEach((staff, v) => {
      const end = from + BARS_PER_LINE >= layout.bars ? ' |]' : ' |';
      body.push(`[V:${v + 1}] ` + staff.bars.slice(from, from + BARS_PER_LINE).join(' | ') + end);
    });
  }
  return [...head, ...body].join('\n') + '\n';
}

// ── Standard MIDI File ─────────────────────────────────────────────────
const TICKS_PER_QUARTER = 480;
const PROGRAM = { piano: 0, guitar: 25, other: 0 };  // General MIDI: grand piano, steel guitar

function variableLength(value) {
  const bytes = [value & 0x7f];
  while ((value >>= 7) > 0) bytes.unshift((value & 0x7f) | 0x80);
  return bytes;
}

// A type-0 file at the given tempo, so a DAW or notation program lines the
// notes up with its own bar lines.
export function toMidi(notes, { tempo, instrument = 'other' }) {
  const ticks = seconds => Math.max(0, Math.round(seconds * tempo / 60 * TICKS_PER_QUARTER));
  const events = [];
  for (const n of notes) {
    const on = ticks(n.onset);
    events.push({ at: on, order: 1, bytes: [0x90, n.pitch, 80] });
    events.push({ at: Math.max(on + 1, ticks(n.offset)), order: 0, bytes: [0x80, n.pitch, 0] });
  }
  // Note-offs before note-ons at the same tick, so a repeated note is not cut.
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  const microseconds = Math.round(60000000 / tempo);
  const track = [0, 0xff, 0x51, 3, (microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff,
    0, 0xc0, PROGRAM[instrument] ?? 0];
  let now = 0;
  for (const event of events) { track.push(...variableLength(event.at - now), ...event.bytes); now = event.at; }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = value => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, TICKS_PER_QUARTER >> 8, TICKS_PER_QUARTER & 0xff,
    0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track]);
}
