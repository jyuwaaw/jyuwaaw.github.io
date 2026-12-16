// Fingered notes -> a guitar tab the page can draw: bars of events on the
// sixteenth grid, each with the fret on every string that sounds and the
// rhythm value its stem shows. No drawing here, so it can be tested.
import { fretOn } from './transcribe.mjs';
import { barGrid, splitDuration } from './transcribe-score.mjs';

// Notes within this many seconds are plucked together.
const TOGETHER = 0.03;

// Every note gets a string. The model's choice stands; a note it left
// unplaced goes on the free string that needs the lowest fret, and a note no
// free string can sound is left out of the tab.
export function placeNotes(notes, tab) {
  const sorted = [...notes].sort((a, b) => a.onset - b.onset || b.pitch - a.pitch);
  const placed = [];
  for (const note of sorted) {
    const taken = new Set(placed.filter(p => Math.abs(p.onset - note.onset) <= TOGETHER).map(p => p.string));
    if (note.string && !taken.has(note.string)) { placed.push(note); continue; }
    const choices = [1, 2, 3, 4, 5, 6].filter(string => !taken.has(string))
      .map(string => ({ string, fret: fretOn(tab, string, note.pitch) })).filter(c => c.fret !== null);
    if (!choices.length) continue;
    const best = choices.reduce((a, b) => (b.fret < a.fret ? b : a));
    placed.push({ ...note, ...best, how: 'pluck' });
  }
  return placed;
}

// events: [{ bar, at, value, time, notes: [{ string, fret, how, from }] }]
// (a harmonic's `fret` is the one it is touched at, or held at when it also has `artificial`),
// where `at` is the sixteenth within the bar, `value` the length the stem
// shows in sixteenths, `time` the second the event is played at, and `from`
// the index of the event that last used the string (where a hammer-on,
// pull-off or slide comes from), or -1. `step` is the seconds in a sixteenth.
export function tabLayout(notes, sheet, tab) {
  const placed = placeNotes(notes, tab);
  if (!placed.length) return { bars: 0, barSteps: 16, beat: 4, step: 0, events: [] };
  const { step, barSteps, beat, starts: stepOf } = barGrid(placed, sheet);
  const byStart = new Map();
  const played = new Map();
  for (const note of placed) {
    const start = stepOf.get(note);
    played.set(start, Math.min(played.get(start) ?? Infinity, note.onset));
    const strings = byStart.get(start) || byStart.set(start, new Map()).get(start);
    // Two notes rounded onto one sixteenth of one string: the first one stays.
    if (!strings.has(note.string)) strings.set(note.string, { string: note.string, fret: note.fret, how: note.how || 'pluck', ...(note.artificial ? { artificial: true } : {}) });
  }
  const starts = [...byStart.keys()].sort((a, b) => a - b);
  const bars = Math.floor(starts.at(-1) / barSteps) + 1;
  const last = new Map();
  const events = starts.map((start, i) => {
    const at = start % barSteps;
    // Strings ring on, as in fingerstyle tabs: a stem shows the time to the
    // next pluck or to the bar line, and one that starts off the beat stops at the next beat.
    const gap = Math.min((i + 1 < starts.length ? starts[i + 1] : bars * barSteps) - start, barSteps - at);
    const room = at % beat ? Math.min(gap, beat - at % beat) : gap;
    const sounded = [...byStart.get(start).values()].sort((a, b) => a.string - b.string)
      .map(note => ({ ...note, from: last.has(note.string) ? last.get(note.string) : -1 }));
    for (const note of sounded) last.set(note.string, i);
    return { bar: Math.floor(start / barSteps), at, value: splitDuration(at, room)[0], time: played.get(start), notes: sounded };
  });
  return { bars, barSteps, beat, step, events };
}

// Where the playing is at `time`, in sixteenths from the first bar line. It is
// on each event at the moment that event sounds and moves evenly in between,
// so the playhead stays with the music however the player's tempo wanders.
export function tabStep({ bars, barSteps, step, events }, time) {
  if (!events.length) return 0;
  const stepOf = event => event.bar * barSteps + event.at;
  const first = events[0], final = events.at(-1);
  if (time <= first.time) return Math.max(0, stepOf(first) - (first.time - time) / step);
  if (time >= final.time) return Math.min(bars * barSteps, stepOf(final) + (time - final.time) / step);
  let low = 0, high = events.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (events[middle].time <= time) low = middle; else high = middle;
  }
  const from = events[low], to = events[high];
  return stepOf(from) + (time - from.time) / (to.time - from.time) * (stepOf(to) - stepOf(from));
}

// Beamed groups: runs of events shorter than a quarter inside one beat.
// Returns arrays of event indexes; an event alone in its beat is a group of one.
export function beamGroups({ events, beat }) {
  const groups = [];
  events.forEach((event, i) => {
    if (event.value >= 4) return;
    const previous = groups.at(-1);
    const before = previous && events[previous.at(-1)];
    if (before && previous.at(-1) === i - 1 && before.bar === event.bar && Math.floor(before.at / beat) === Math.floor(event.at / beat)) previous.push(i);
    else groups.push([i]);
  });
  return groups;
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
// "标准调弦", or the open strings from string 6 to string 1.
export function tuningLabel(tuning) {
  const standard = [40, 45, 50, 55, 59, 64];
  if (tuning.every((open, i) => open === standard[i])) return '标准调弦';
  return '调弦 ' + tuning.map(open => NAMES[open % 12]).join(' ');
}
