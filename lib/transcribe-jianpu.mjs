// Numbered notation (简谱) for one sung line that already sits on the sixteenth-note grid.
// A note is its scale degree, 1 to 7, counted from the key's tonic (movable do); dots above and below are octaves.
// Length is written the way a singer reads it: a plain number is a quarter note, each line under it halves it,
// a dash holds it one more beat, a dot adds half.

// Semitones above the tonic → the degree and how it is altered. A minor key is written from its relative major,
// so its raised seventh is a sharpened 5.
const DEGREES = [[1, 0], [1, 1], [2, 0], [3, -1], [3, 0], [4, 0], [4, 1], [5, 0], [6, -1], [6, 0], [7, -1], [7, 0]];
const LINES = { 1: 2, 2: 1, 3: 1, 4: 0, 6: 0 };
const mod = (a, b) => ((a % b) + b) % b;

// `tonic` is a pitch class, `base` the MIDI pitch of the 1 that carries no octave dot.
export function jianpuPitch(pitch, tonic, base, minor = false) {
  const semitones = mod(pitch - tonic, 12);
  let [digit, accidental] = DEGREES[semitones];
  if (minor && semitones === 8) { digit = 5; accidental = 1; }
  return { digit, accidental, octave: Math.floor((pitch - base) / 12) };
}

// The octave to call plain: the one that leaves the most notes without a dot.
export function jianpuBase(pitches, tonic) {
  let best = 60 + mod(tonic, 12), most = -1;
  for (let base = mod(tonic, 12); base <= 108; base += 12) {
    const count = pitches.filter(p => p >= base && p < base + 12).length;
    if (count > most) { most = count; best = base; }
  }
  return most > 0 ? best : 60 + mod(tonic, 12) - (mod(tonic, 12) > 6 ? 12 : 0);
}

// How many steps one beat group holds: a quarter note, or three eighths in 6/8, 9/8 and 12/8.
export function jianpuGroup([count, unit]) {
  if (unit === 8) return count % 3 === 0 && count > 3 ? 6 : 2;
  return 4;
}

// notes: [{ step, len, pitch, id }], one voice. Returns what to write from `from` to `to` (both on bar lines), in
// order, every step covered: { kind: 'note' | 'rest' | 'dash' | 'dot', step, len, bar, lines, dotted, tied, id,
// start, pitch, digit, accidental ('#', 'b', 'n' or ''), octave }. `keyAt(bar)` gives { tonic, base, minor }.
export function jianpu(notes, { barSteps, group = 4, from, to, keyAt }) {
  const out = [];
  const sorted = notes.filter(n => n.step < to && n.step + n.len > from).sort((a, b) => a.step - b.step);
  // A span cut at the bar lines and at the beats inside each bar.
  function cells(step, end) {
    const list = [];
    while (step < end) {
      const inBar = mod(step, barSteps), len = Math.min(barSteps - inBar, group - (inBar % group), end - step);
      list.push({ step, len, at: inBar % group, barStart: inBar === 0, bar: Math.floor(step / barSteps) });
      step += len;
    }
    return list;
  }
  function rest(step, end) {
    for (const cell of cells(step, end)) {
      let { step: at, len } = cell, inside = cell.at;
      while (len > 0) {
        const value = [4, 2, 1].find(v => v <= len && inside % v === 0);
        out.push({ kind: 'rest', step: at, len: value, bar: cell.bar, lines: LINES[value], dotted: false, tied: false, digit: 0, accidental: '', octave: 0 });
        at += value; inside += value; len -= value;
      }
    }
  }
  // An accidental holds to the end of its bar, as on a staff: an altered note is always marked, and a plain one
  // is marked natural when the same note was altered earlier in the bar.
  let markedBar = null; const altered = new Map();
  function sign(bar, p) {
    if (bar !== markedBar) { altered.clear(); markedBar = bar; }
    const key = p.digit + ':' + p.octave, before = altered.get(key) || 0;
    altered.set(key, p.accidental);
    return p.accidental > 0 ? '#' : p.accidental < 0 ? 'b' : before ? 'n' : '';
  }
  let at = from;
  sorted.forEach((n, i) => {
    const start = Math.max(n.step, at), end = Math.min(to, n.step + n.len, i + 1 < sorted.length ? Math.max(sorted[i + 1].step, start) : Infinity);
    if (end <= start) return;
    if (start > at) rest(at, start);
    // `beat`: the symbol before is a whole beat of this note, so a dash can hold it; `digit`: and it is the number itself, so a dot can.
    let first = true, beat = false, digit = false;
    for (const cell of cells(start, end)) {
      const key = keyAt(cell.bar), p = jianpuPitch(n.pitch, key.tonic, key.base, key.minor);
      const same = { bar: cell.bar, id: n.id, start: n.step, pitch: n.pitch, digit: p.digit, octave: p.octave };
      if (!first && !cell.barStart && group === 4 && cell.len === 4 && beat) {
        out.push({ kind: 'dash', step: cell.step, len: 4, lines: 0, dotted: false, tied: false, accidental: '', ...same }); digit = false; continue;
      }
      if (!first && !cell.barStart && group === 4 && cell.len === 2 && digit) {
        out.push({ kind: 'dot', step: cell.step, len: 2, lines: 0, dotted: false, tied: false, accidental: '', ...same }); beat = false; digit = false; continue;
      }
      const values = cell.len === 5 ? [4, 1] : [cell.len]; let step = cell.step;
      for (const value of values) {
        out.push({ kind: 'note', step, len: value, lines: LINES[value], dotted: value === 3 || value === 6, tied: !first, accidental: sign(cell.bar, p), ...same });
        step += value; first = false;
      }
      beat = digit = group === 4 && cell.at === 0 && cell.len === 4;
    }
    at = end;
  });
  if (at < to) rest(at, to);
  return out;
}
