// The contract between the transcriber page and its Worker route, and the
// one place that turns a model's corrections into notes. No browser or Worker
// APIs here, so the page, the Worker and the tests all use the same code.

// Evaluated on clips of this length; longer audio is cut to a window.
export const MAX_SECONDS = 30;
// The page sends 24 kHz mono 16-bit WAV: lossless, and 30 s stays under 2 MB as a data URL.
export const UPLOAD_SAMPLE_RATE = 24000;
// A 30 s virtuoso étude gave the detector about 360 candidates.
export const MAX_CANDIDATES = 900;
export const MIN_PITCH = 21;   // A0
export const MAX_PITCH = 108;  // C8

export const instruments = [
  // fingered: a deep run also says which string each note is on.
  { key: 'guitar', label: '吉他', prompt: 'guitar', fingered: true },
  // pedalled: a deep run also says when the sustain pedal is down.
  { key: 'piano', label: '钢琴', prompt: 'piano', pedalled: true },
  { key: 'other', label: '其他乐器', prompt: 'instrument' },
];

// Two ways from a recording to notes, both measured in tools/transcribe-eval:
// quick: the model corrects the notes the in-browser detector found (seconds, cents);
// deep:  the model writes and runs its own analysis code (minutes, about a dollar).
export const modes = ['quick', 'deep'];

export const TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// Guitar fingering, which a deep run works out along with the notes. Strings
// are numbered as tabs number them, 1 the highest; a tuning lists the open
// strings from string 6 to string 1, without the capo.
export const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];
export const MAX_CAPO = 12;
export const MAX_FRET = 24;
// How a note starts, in the order the deep answer numbers them.
export const TECHNIQUES = ['pluck', 'hammer', 'pull', 'slide', 'harmonic'];
// The three that come from the note before on the same string, and are not plucked again.
export const slurred = how => how === 'hammer' || how === 'pull' || how === 'slide';
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const noteName = midi => NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);

const finite = value => typeof value === 'number' && Number.isFinite(value);
const pitchOk = value => Number.isInteger(value) && value >= MIN_PITCH && value <= MAX_PITCH;
const round3 = value => Math.round(value * 1000) / 1000;

// Candidate rows as the page sends them: [onset s, offset s, MIDI pitch, strength 0–1].
export function readCandidates(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_CANDIDATES) return null;
  const clean = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 4) return null;
    const [onset, offset, pitch, strength] = row;
    if (!finite(onset) || !finite(offset) || !finite(strength) || !pitchOk(pitch)) return null;
    if (onset < 0 || onset > MAX_SECONDS + 1 || offset <= onset || offset > MAX_SECONDS + 5) return null;
    clean.push([round3(onset), round3(offset), pitch, Math.max(0, Math.min(1, round3(strength)))]);
  }
  return clean.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
}

// Length in seconds of a canonical PCM WAV, or null when the bytes are not the
// mono 16-bit file the page encodes. `bytes` needs the 44-byte header;
// `totalBytes` is the size of the whole file, and the sizes the header gives
// have to agree with it, so that the length is the length of what is there.
export function wavSeconds(bytes, totalBytes) {
  if (bytes.length < 44) return null;
  const text = (at, length) => String.fromCharCode(...bytes.slice(at, at + length));
  const u16 = at => bytes[at] | (bytes[at + 1] << 8);
  const u32 = at => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  if (text(0, 4) !== 'RIFF' || text(8, 8) !== 'WAVEfmt ' || text(36, 4) !== 'data') return null;
  if (u16(20) !== 1 || u16(22) !== 1 || u16(34) !== 16 || u32(24) !== UPLOAD_SAMPLE_RATE) return null;
  if (u32(16) !== 16 || u16(32) !== 2 || u32(28) !== UPLOAD_SAMPLE_RATE * 2) return null;
  const data = totalBytes - 44;
  if (!Number.isInteger(data) || data % 2 || u32(4) !== data + 36 || u32(40) !== data) return null;
  return data / 2 / UPLOAD_SAMPLE_RATE;
}

// What the model reads next to the recording. The row number is how it refers
// to a candidate when it removes or changes one.
export function candidateTable(rows) {
  return ['i onset offset midi name strength',
    ...rows.map(([onset, offset, pitch, strength], i) =>
      `${i} ${onset.toFixed(3)} ${offset.toFixed(3)} ${pitch} ${noteName(pitch)} ${strength.toFixed(2)}`)].join('\n');
}

// How the model says the notes should be written down, with a safe default
// for anything it left out or got out of range.
function tidyDescription(result) {
  // To a tenth: at 126.5, a whole number is a sixteenth out after half a minute.
  const tempo = finite(result.tempo_bpm) ? Math.max(30, Math.min(300, Math.round(result.tempo_bpm * 10) / 10)) : 100;
  const beats = [2, 3, 4, 5, 6, 7, 9, 12].includes(result.meter_beats) ? result.meter_beats : 4;
  const unit = [2, 4, 8].includes(result.meter_unit) ? result.meter_unit : 4;
  return {
    summary: typeof result.summary === 'string' ? result.summary.trim().slice(0, 200) : '',
    tempo, meter: [beats, unit],
    key: { tonic: TONICS.includes(result.key_tonic) ? result.key_tonic : 'C', minor: result.key_mode === 'minor' },
    downbeat: finite(result.first_downbeat) ? Math.max(0, Math.min(MAX_SECONDS, round3(result.first_downbeat))) : 0,
  };
}

const timesOk = (onset, offset) => finite(onset) && finite(offset) && onset >= 0 && onset <= MAX_SECONDS + 1 && offset > onset;

// The quick answer, reduced to what the page can apply. Anything out of range
// is dropped rather than repaired: a wrong index must not move a note.
export function tidyCorrections(result, count) {
  const index = i => Number.isInteger(i) && i >= 0 && i < count;
  const remove = [...new Set((result.remove || []).filter(index))].sort((a, b) => a - b);
  const removed = new Set(remove);
  const seen = new Set();
  const change = (result.change || [])
    .filter(c => index(c.i) && !removed.has(c.i) && !seen.has(c.i) && seen.add(c.i) && pitchOk(c.pitch) && finite(c.offset))
    .map(c => ({ i: c.i, pitch: c.pitch, offset: round3(c.offset) }));
  const add = (result.add || [])
    .filter(n => timesOk(n.onset, n.offset) && pitchOk(n.pitch))
    .slice(0, MAX_CANDIDATES)
    .map(n => ({ onset: round3(n.onset), offset: round3(Math.min(n.offset, MAX_SECONDS + 5)), pitch: n.pitch }));
  return { ...tidyDescription(result), remove, change, add };
}

// The tuning and capo of a deep answer, or null when it gave none that a
// guitar could have.
function tidyTab(result) {
  const { tuning, capo } = result;
  if (!Array.isArray(tuning) || tuning.length !== 6 || !tuning.every(open => Number.isInteger(open) && open >= 24 && open <= 76)) return null;
  if (!Number.isInteger(capo) || capo < 0 || capo > MAX_CAPO) return null;
  return { tuning, capo };
}

// The fret a tab prints for `pitch` on `string`: counted from the capo. Null
// when that string cannot sound the pitch.
export function fretOn(tab, string, pitch) {
  if (!Number.isInteger(string) || string < 1 || string > 6) return null;
  const fret = pitch - tab.tuning[6 - string] - tab.capo;
  return fret >= 0 && fret <= MAX_FRET ? fret : null;
}

// A string's natural harmonics: how far above the open string each sounds,
// in semitones, and the fret the finger touches for it.
const NODES = new Map([[12, 12], [19, 7], [24, 5], [28, 4]]);

// What a tab prints for a harmonic that sounds `pitch` on `string`. A natural
// one: the fret touched. Any other is taken as an artificial one, an octave
// above a held note and touched twelve frets above it: the fret held, with
// `artificial` set. Frets count from the capo. Null when the string has no
// such harmonic.
export function harmonicOn(tab, string, pitch) {
  if (!Number.isInteger(string) || string < 1 || string > 6) return null;
  const above = pitch - tab.tuning[6 - string] - tab.capo;
  if (NODES.has(above)) return { fret: NODES.get(above), artificial: false };
  const held = above - 12;
  return held >= 1 && held + 12 <= MAX_FRET ? { fret: held, artificial: true } : null;
}

// The sustain pedal of a deep answer: each time it is held, as [down, up] in
// seconds, in order and never overlapping. Rows that cannot be a pedal are dropped.
export const MAX_PEDAL = 400;
function tidyPedal(result) {
  const held = (Array.isArray(result.pedal) ? result.pedal : [])
    .filter(row => Array.isArray(row) && row.length === 2 && timesOk(row[0], row[1]))
    .map(([down, up]) => [round3(down), round3(Math.min(up, MAX_SECONDS + 5))])
    .sort((a, b) => a[0] - b[0]);
  const pedal = [];
  for (const [down, up] of held) {
    const last = pedal.at(-1);
    if (last && down <= last[1]) last[1] = Math.max(last[1], up);
    else pedal.push([down, up]);
  }
  return pedal.slice(0, MAX_PEDAL);
}

// How long the notes sound with the pedal: a key let go while the pedal is
// down rings on until the pedal comes up, or until the same key is struck again.
export function sustained(notes, pedal) {
  if (!pedal?.length) return notes;
  const out = notes.map(note => {
    const held = pedal.find(([down, up]) => down <= note.offset && note.offset < up);
    return { ...note, offset: held ? held[1] : note.offset };
  });
  const ringing = new Map();
  for (const note of [...out].sort((a, b) => a.onset - b.onset)) {
    const before = ringing.get(note.pitch);
    if (before && before.offset > note.onset && note.onset > before.onset) before.offset = note.onset;
    ringing.set(note.pitch, note);
  }
  return out;
}

// A note on the string it was played on: the fret that gives, and how the
// note starts. A harmonic the string has no place for is an ordinary note at
// that fret. Null when the string cannot sound the pitch at all.
export function fingered(note, tab, string, how) {
  const harmonic = how === 'harmonic' ? harmonicOn(tab, string, note.pitch) : null;
  if (harmonic) return { ...note, string, fret: harmonic.fret, how, ...(harmonic.artificial ? { artificial: true } : {}) };
  const fret = fretOn(tab, string, note.pitch);
  return fret === null ? null : { ...note, string, fret, how: how === 'harmonic' ? 'pluck' : how };
}

// The deep answer: the model's own notes, as rows of [onset, offset, pitch],
// or for a guitar [onset, offset, pitch, string, technique]. The fret is
// worked out here rather than asked for, so a row cannot contradict itself;
// a string that cannot sound its note is dropped and the note kept. A piano's
// answer may carry the pedal; the notes then end where the keys were let go.
export function tidyTranscription(result) {
  const tab = tidyTab(result);
  const pedal = tidyPedal(result);
  let placed = 0;
  const notes = (result.notes || [])
    .filter(row => Array.isArray(row) && (row.length === 3 || row.length === 5) && timesOk(row[0], row[1]) && pitchOk(Math.round(row[2])))
    .slice(0, MAX_CANDIDATES)
    .map(([onset, offset, pitch, string, technique]) => {
      const note = { onset: round3(onset), offset: round3(Math.min(offset, MAX_SECONDS + 5)), pitch: Math.round(pitch), source: 'kept' };
      const onString = tab ? fingered(note, tab, string, TECHNIQUES[technique] || 'pluck') : null;
      if (!onString) return note;
      placed++;
      return onString;
    })
    .sort((a, b) => a.onset - b.onset || a.pitch - b.pitch);
  return { ...tidyDescription(result), notes, ...(placed ? { tab } : {}), ...(pedal.length ? { pedal } : {}) };
}

// Candidates + corrections -> the notes to show. Each note says where it came
// from, so the page can draw what the model touched.
export function applyCorrections(rows, corrections) {
  const removed = new Set(corrections.remove);
  const changed = new Map(corrections.change.map(c => [c.i, c]));
  const notes = [];
  rows.forEach(([onset, offset, pitch], i) => {
    if (removed.has(i)) return;
    const c = changed.get(i);
    if (!c) { notes.push({ onset, offset, pitch, source: 'kept' }); return; }
    // A changed note keeps the detector's onset; only pitch and ending move.
    notes.push({ onset, offset: c.offset > onset ? c.offset : offset, pitch: c.pitch,
      source: c.pitch !== pitch ? 'repitched' : 'kept' });
  });
  for (const n of corrections.add) notes.push({ ...n, source: 'added' });
  return notes.sort((a, b) => a.onset - b.onset || a.pitch - b.pitch);
}

// Detector output with nothing corrected, in the same shape.
export const candidateNotes = rows => rows.map(([onset, offset, pitch]) => ({ onset, offset, pitch, source: 'kept' }));
