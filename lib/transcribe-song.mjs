// A whole song with a singer: the contract between the page and the Worker's song route, and the one
// place that turns the model's answer into what the song view reads. No browser or Worker APIs here.
import { MAX_CAPO, MAX_PITCH, MIN_PITCH, TONICS, UPLOAD_SAMPLE_RATE } from './transcribe.mjs';

// The runs this was measured on were songs of 3:20 to 5:00. Seven minutes of 24 kHz mono 16-bit WAV is 20 MB.
export const SONG_MIN_SECONDS = 30;
export const SONG_MAX_SECONDS = 420;
export const SONG_SAMPLE_RATE = UPLOAD_SAMPLE_RATE;
export const SONG_MAX_BYTES = 44 + SONG_MAX_SECONDS * SONG_SAMPLE_RATE * 2 + 1024;
// Three songs gave 455 to 538 sung notes and 150 to 260 chords.
export const SONG_MAX_NOTES = 2500;
export const SONG_MAX_CHORDS = 1500;

export const SECTION_NAMES = ['intro', 'verse', 'pre-chorus', 'chorus', 'bridge', 'break', 'outro'];
const SECTION_LABELS = { intro: '前奏', verse: '主歌', 'pre-chorus': '预副歌', chorus: '副歌', bridge: '桥段', break: '间奏', outro: '尾奏' };

// A chord as a player reads it: C, Am, F/A, G7, Dsus4, Bbmaj7, C#m7b5. "N" is no harmony.
const CHORD = /^[A-G][#b]?[A-Za-z0-9#+()°ø-]{0,14}(\/[A-G][#b]?)?$/;
export const chordOk = name => typeof name === 'string' && (name === 'N' || CHORD.test(name));

const finite = value => typeof value === 'number' && Number.isFinite(value);
const round3 = value => Math.round(value * 1000) / 1000;
const FLAT = { 'C#': 'Db', 'D#': 'Eb', 'G#': 'Ab', 'A#': 'Bb', Gb: 'F#' };

// The answer, reduced to what the page can show. Rows that cannot be right are dropped, not repaired.
// `seconds` is the length of the recording that was sent. Null when there is no song in it.
export function tidySong(answer, seconds) {
  if (!answer || answer.usable !== true || !(seconds > 0)) return null;
  const inside = (start, end) => finite(start) && finite(end) && start >= 0 && start < seconds + 1 && end > start;
  const notes = (Array.isArray(answer.melody) ? answer.melody : [])
    .filter(row => Array.isArray(row) && row.length === 3 && inside(row[0], row[1]) && Number.isInteger(Math.round(row[2])) && Math.round(row[2]) >= MIN_PITCH && Math.round(row[2]) <= MAX_PITCH)
    .slice(0, SONG_MAX_NOTES)
    .map(([onset, offset, pitch]) => ({ onset: round3(onset), offset: round3(Math.min(offset, seconds + 1)), pitch: Math.round(pitch) }))
    .sort((a, b) => a.onset - b.onset || a.pitch - b.pitch);
  const chords = (Array.isArray(answer.chords) ? answer.chords : [])
    .filter(c => c && inside(c.start, c.end) && chordOk(c.chord))
    .slice(0, SONG_MAX_CHORDS)
    .map(c => ({ start: round3(c.start), end: round3(Math.min(c.end, seconds + 1)), chord: c.chord }))
    .sort((a, b) => a.start - b.start);
  if (!notes.length || !chords.some(c => c.chord !== 'N')) return null;
  let sections = (Array.isArray(answer.sections) ? answer.sections : [])
    .filter(s => s && inside(s.start, s.end) && SECTION_NAMES.includes(s.name))
    .slice(0, 60)
    .map(s => ({ start: round3(s.start), end: round3(Math.min(s.end, seconds)), label: SECTION_LABELS[s.name] }))
    .sort((a, b) => a.start - b.start);
  // The page lays the song out by its sections: without any, the whole of it is one. And what lies before the
  // first one, or between two, belongs to the one before: chords there would otherwise be on no sheet.
  if (!sections.length) sections = [{ start: 0, end: round3(seconds), label: '全曲' }];
  sections[0].start = 0;
  sections.forEach((section, i) => { const next = sections[i + 1]; if (next && next.start > section.end) section.end = next.start; });
  const tempo = finite(answer.tempo_bpm) ? Math.max(30, Math.min(300, Math.round(answer.tempo_bpm * 10) / 10)) : 100;
  const beats = [2, 3, 4, 5, 6, 7, 9, 12].includes(answer.meter_beats) ? answer.meter_beats : 4;
  const unit = [2, 4, 8].includes(answer.meter_unit) ? answer.meter_unit : 4;
  const tonic = FLAT[answer.key_tonic] || answer.key_tonic;
  const capo = Number.isInteger(answer.guitar_capo) && answer.guitar_capo >= 0 && answer.guitar_capo <= MAX_CAPO ? answer.guitar_capo : 0;
  const shapes = {};
  for (const pair of Array.isArray(answer.guitar_shapes) ? answer.guitar_shapes.slice(0, 80) : []) {
    if (pair && chordOk(pair.chord) && chordOk(pair.shape) && pair.chord !== 'N' && pair.shape !== 'N') shapes[pair.chord] = pair.shape;
  }
  const sorted = notes.map(n => n.pitch).sort((a, b) => a - b);
  return {
    kind: 'sung',
    summary: typeof answer.summary === 'string' ? answer.summary.trim().slice(0, 200) : '',
    seconds: round3(seconds),
    sheet: { tempo, meter: [beats, unit], key: { tonic: TONICS.includes(tonic) ? tonic : 'C', minor: answer.key_mode === 'minor' },
      downbeat: finite(answer.first_downbeat) ? Math.max(0, Math.min(seconds, round3(answer.first_downbeat))) : 0 },
    tempo, meter: `${beats}/${unit}`,
    notes: joined(notes, tempo),
    // A low voice is written an octave up, as a tenor's line is.
    writtenShift: sorted[sorted.length >> 1] < 60 ? 12 : 0,
    chords, sections, capo, shapes: capo ? shapes : {},
    pad: pad(chords),
  };
}

// A sung line is written joined up: a gap shorter than an eighth note before the next note is breath, not a rest.
function joined(notes, tempo) {
  const eighth = 30 / tempo;
  return notes.map((n, i) => {
    const next = notes[i + 1];
    return next && next.onset > n.onset && next.onset - n.offset <= eighth ? { ...n, offset: next.onset } : n;
  });
}

// A soft chord to play under the sung line when only the notes are heard: the bass note and the chord in
// the middle of the keyboard, struck at each change.
const PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const TONES = [['maj7', [0, 4, 7, 11]], ['m7b5', [0, 3, 6, 10]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]],
  ['m7', [0, 3, 7, 10]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['', [0, 4, 7]]];
const pitchClass = name => (PITCH_CLASS[name[0]] + (name.match(/#/g) || []).length - (name.match(/b/g) || []).length + 12) % 12;
function pad(chords) {
  const notes = [];
  for (const c of chords) {
    const m = c.chord.match(/^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/);
    if (!m) continue;
    const root = pitchClass(m[1]), quality = m[2].replace('min', 'm'), tones = (TONES.find(([kind]) => kind && quality.startsWith(kind)) || TONES[TONES.length - 1])[1];
    notes.push({ onset: c.start, offset: c.end, pitch: 36 + (m[3] ? pitchClass(m[3]) : root) });
    for (const t of tones) notes.push({ onset: c.start, offset: c.end, pitch: 52 + ((root + t - 4 + 12) % 12) });
  }
  return notes;
}
