// A whole song on the page: its sections, its chords bar by bar, and a score that follows the music and can be
// corrected by hand.
// The notes are put on the sixteenth-note grid once; from then on they live on that grid (start, length, pitch),
// so moving one note never re-fits the others. The recording's own timing is kept as a map from grid steps to
// seconds, taken from where the notes were actually played.
import { SONG_PLAYS, SONG_STOP } from './song-events.js';
import { toAbc, barGrid, splitDuration, keySignature, toMidi } from '@/lib/transcribe-score.mjs';
import { jianpu, jianpuBase, jianpuGroup } from '@/lib/transcribe-jianpu.mjs';
import { audioContext, musicPlays } from './audio.js';
import { BUILT_IN, VOICES, loadVoice, readyVoice } from './voices.js';

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], MAJOR = [0, 2, 4, 5, 7, 9, 11];
const noteName = p => NAMES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);
const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const round3 = x => Math.round(x * 1000) / 1000;
const pretty = chord => chord.replace(/#/g, '♯').replace(/([A-G])b/g, '$1♭');
const TOKEN = /"[^"]*"|\[K:[^\]]*\]|(\[[^\]]+\]|[\^_=]*[A-Ga-gz][,']*)(\d*)(-?)|( +)/g;

// `root` holds the controls, marked with data-el; `classes` are the CSS-module names for what is built here.
// Returns the function that takes it all down again.
export function mountSong(root, SONG, { abcjs, base, classes }) {
  const $ = name => root.querySelector(`[data-el="${name}"]`);
  const undoers = [];
  const listen = (target, type, handler, options) => { target.addEventListener(type, handler, options); undoers.push(() => target.removeEventListener(type, handler, options)); };
  const sheet = SONG.sheet, piano = SONG.kind === 'piano', SHIFT = SONG.writtenShift || 0;

  const paper = $('paper');

  // ── The grid, and the recording's time for each step ─────────────────────
  // A song with vocals may carry a second layer: the accompaniment's own part, on staves under the sung line.
  const ALL = [...SONG.notes.map(n => ({ ...n, layer: piano ? 'main' : 'voice' })), ...(SONG.part || []).map(n => ({ ...n, layer: 'part' }))];
  const g0 = barGrid(ALL, sheet);
  const STEP = g0.step, ORIGIN = g0.origin, BAR = g0.barSteps, BARSEC = STEP * BAR;
  const ORIGINAL = ALL.map((n, i) => ({ id: i, start: g0.starts.get(n), len: Math.max(1, Math.round((n.offset - n.onset) / STEP)), pitch: n.pitch, layer: n.layer }));
  const AS = [], AT = [];
  {
    const bucket = new Map();
    ORIGINAL.forEach((n, i) => { (bucket.get(n.start) || bucket.set(n.start, []).get(n.start)).push(ALL[i].onset); });
    for (const [step, times] of [...bucket].sort((a, b) => a[0] - b[0])) {
      const time = times.reduce((a, b) => a + b, 0) / times.length;
      if (!AT.length || time > AT[AT.length - 1] + 1e-3) { AS.push(step); AT.push(time); }
    }
  }
  function along(xs, ys, x, slope) {
    const n = xs.length - 1;
    if (x <= xs[0]) return ys[0] + (x - xs[0]) * slope;
    if (x >= xs[n]) return ys[n] + (x - xs[n]) * slope;
    let lo = 0, hi = n;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    return ys[lo] + (x - xs[lo]) / (xs[hi] - xs[lo]) * (ys[hi] - ys[lo]);
  }
  const timeOf = step => along(AS, AT, step, STEP), stepOf = time => along(AT, AS, time, 1 / STEP);

  // ── The notes being edited ────────────────────────────────────────────────
  const STORE = 'note-for-note-edit:' + SONG.key + ':' + ALL.length;
  let notes = null, selected = null, undo = [], redo = [];
  try { const saved = JSON.parse(localStorage.getItem(STORE)); if (saved && Array.isArray(saved.notes) && saved.notes.length) notes = saved.notes; } catch { /* a fresh start */ }
  if (!notes) notes = ORIGINAL.map(n => ({ ...n }));
  for (const n of notes) if (!n.layer) n.layer = piano ? 'main' : 'voice';
  let nextId = Math.max(ORIGINAL.length - 1, ...notes.map(n => n.id)) + 1;
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify({ notes })); } catch { /* private mode */ } };
  const byId = id => notes.find(n => n.id === id);
  function changes() {
    const seen = new Set(); let count = 0;
    for (const n of notes) { seen.add(n.id); const o = ORIGINAL[n.id]; if (!o || o.start !== n.start || o.len !== n.len || o.pitch !== n.pitch) count++; }
    return count + ORIGINAL.filter(o => !seen.has(o.id)).length;
  }
  // Staves: a piano piece has two; a song has the sung line, then the part's upper and lower staff where it has notes.
  const partHas = () => ({ hi: notes.some(n => n.layer === 'part' && n.pitch >= 60), lo: notes.some(n => n.layer === 'part' && n.pitch < 60) });
  function staffOf(n) {
    if (piano) return n.pitch < 60 ? 1 : 0;
    if (n.layer !== 'part') return 0;
    return n.pitch >= 60 ? 1 : (partHas().hi ? 2 : 1);
  }
  // The notes of one stroke on a staff, lowest first, as the engraver writes them in a chord.
  function strokeAt(staff, step) {
    let start = -Infinity;
    for (const n of notes) if (staffOf(n) === staff && n.start <= step && n.start > start) start = n.start;
    const seen = new Set();
    return notes.filter(n => staffOf(n) === staff && n.start === start).sort((a, b) => a.pitch - b.pitch).filter(n => !seen.has(n.pitch) && seen.add(n.pitch));
  }

  // ── Engraving ─────────────────────────────────────────────────────────────
  const options = { tempo: 60 / (4 * STEP), meter: sheet.meter, key: sheet.key, downbeat: ORIGIN, instrument: piano ? 'piano' : 'other', title: '' };
  const synthetic = (list, shift) => list.map(n => ({ onset: ORIGIN + n.start * STEP, offset: ORIGIN + (n.start + n.len) * STEP, pitch: n.pitch + shift }));
  function barsOf(abc, voice) {
    const out = [];
    for (const line of abc.split('\n')) if (line.startsWith(`[V:${voice}] `)) out.push(...line.slice(6, line.length - (line.endsWith(' |]') ? 3 : 2)).split(' | '));
    return out;
  }
  const headOf = abc => abc.split('\n').filter(line => line && !/^\[V:\d\] /.test(line));
  function assemble(head, staves, firstBar, perLine) {
    let text = head.join('\n') + '\n'; const meta = [], count = staves[0].length;
    for (let from = 0; from < count; from += perLine) staves.forEach((bars, v) => {
      text += `[V:${v + 1}] `;
      bars.slice(from, from + perLine).forEach((bar, i) => { if (i) text += ' | '; meta.push({ staff: v, bar: firstBar + from + i, char: text.length, text: bar }); text += bar; });
      text += (from + perLine >= count ? ' |]' : ' |') + '\n';
    });
    return { abc: text, meta, firstBar, bars: count };
  }
  // A narrow page gets fewer bars on a line instead of smaller notes: an iPad on a music stand has to be readable.
  // `setWidth` is the width a sheet is being set for when that is not the page's: a sheet to keep is always set full width.
  let setWidth = 0;
  const widthNow = () => setWidth || Math.max(300, Math.round(paper.clientWidth || 900));
  const perLine = wide => Math.max(1, Math.round(wide * Math.min(1, widthNow() / 900)));
  const firstBarOf = list => Math.floor(Math.min(...list.map(n => n.start)) / BAR + 1e-6);
  function engravePiano() {
    const abc = toAbc(synthetic(notes, 0), options);
    return assemble(headOf(abc), [barsOf(abc, 1), barsOf(abc, 2)], firstBarOf(notes), perLine(2));
  }

  // A song with vocals: chord names and section names above the sung line, rests for the intro and the outro,
  // and a key signature per section.
  let INTRO = 0, TOTAL = 0; const MARKS = new Map(), SECTIONS = [];
  const HOME = piano ? null : (sheet.key.minor ? TONICS[(TONICS.indexOf(sheet.key.tonic) + 3) % 12] : sheet.key.tonic);
  if (!piano) {
    INTRO = Math.max(0, Math.round((ORIGIN - sheet.downbeat) / BARSEC));
    const lastChord = Math.max(...SONG.chords.filter(c => c.chord !== 'N').map(c => c.end));
    TOTAL = Math.max(Math.ceil(Math.max(...ORIGINAL.map(n => n.start + 1)) / BAR), Math.ceil((lastChord - ORIGIN) / BARSEC - 0.25));
    const floor = -INTRO * BAR;
    const add = (at, text) => { at = Math.min(Math.max(floor, at), TOTAL * BAR - 4); MARKS.set(at, (MARKS.get(at) || '') + text); };
    const barOf = seconds => Math.min(TOTAL - 1, Math.max(-INTRO, Math.round((seconds - ORIGIN) / BARSEC)));
    const list = [...SONG.sections].sort((a, b) => a.start - b.start);
    list.forEach((section, i) => {
      const from = barOf(section.start), to = i + 1 < list.length ? barOf(list[i + 1].start) : TOTAL;
      SECTIONS.push({ from, to, label: section.label, start: section.start, end: section.end }); add(from * BAR, `"^${section.label}"`);
    });
    let last = null;
    for (const chord of SONG.chords) {
      if (chord.chord === 'N') { last = null; continue; }
      if (chord.chord === last) continue;
      const at = Math.round((chord.start - ORIGIN) / STEP / 4) * 4; last = chord.chord;
      if (at >= floor) add(at, `"${chord.chord}"`);
    }
  }
  function keysPerBar() {
    const fit = (tonic, list) => {
      const scale = new Set(MAJOR.map(i => (i + TONICS.indexOf(tonic)) % 12)); let inside = 0, all = 0;
      for (const n of list) { all += n.len; if (scale.has(((n.pitch % 12) + 12) % 12)) inside += n.len; }
      return all ? inside / all : 0;
    };
    const keys = new Map(); let previous = HOME;
    for (const { from, to } of SECTIONS) {
      const list = notes.filter(n => n.layer !== 'part' && n.start >= from * BAR && n.start < to * BAR); let key = previous;
      if (list.length >= 8) { const best = TONICS.reduce((x, y) => (fit(y, list) > fit(x, list) ? y : x)); key = fit(best, list) - fit(HOME, list) >= 0.08 ? best : HOME; }
      for (let b = from; b < to; b++) keys.set(b, key);
      previous = key;
    }
    return bar => keys.get(bar) || HOME;
  }
  function pieces(note, rest, tie, base0, at, length) {
    const cuts = [...MARKS.keys()].filter(s => s >= base0 + at && s < base0 + at + length).sort((x, y) => x - y).map(s => s - base0);
    const edges = [...new Set([at, ...cuts, at + length])]; let out = '';
    for (let k = 0; k + 1 < edges.length; k++) {
      const mark = MARKS.get(base0 + edges[k]);
      if (mark) out += (k ? ' ' : '') + mark;
      const parts = splitDuration(edges[k], edges[k + 1] - edges[k]);
      parts.forEach((value, p) => { out += note + (value === 1 ? '' : value) + (rest ? '' : p === parts.length - 1 && k + 2 === edges.length ? tie : '-'); });
    }
    return out;
  }
  function engraveSung() {
    const voice = notes.filter(n => n.layer !== 'part'), part = notes.filter(n => n.layer === 'part'), has = partHas();
    const kv = voice.length ? firstBarOf(voice) : 0, kp = part.length ? firstBarOf(part) : 0, keyAt = keysPerBar(), versions = new Map();
    const version = key => {
      if (versions.has(key)) return versions.get(key);
      const abc = voice.length ? toAbc(synthetic(voice, SHIFT), { ...options, key: { tonic: key, minor: false } }) : '';
      const sung = barsOf(abc, 1).map((text, i) => {
        let at = 0, out = '';
        for (const [, note, digits, tie, space] of text.matchAll(/(\[[^\]]+\]|[\^_=]*[A-Ga-gz][,']*)(\d*)(-?)|( +)/g)) {
          if (space) { out += space; continue; }
          const length = digits ? Number(digits) : 1;
          out += pieces(note, note === 'z', tie, (kv + i) * BAR, at, length); at += length;
        }
        return out;
      });
      const played = part.length ? toAbc(synthetic(part, 0), { ...options, instrument: 'piano', key: { tonic: key, minor: false } }) : '';
      return versions.set(key, { sung, hi: barsOf(played, 1), lo: barsOf(played, 2), head: headOf(abc || played) }).get(key);
    };
    const home = version(HOME), counts = [home.sung.length, home.hi.length];
    const first = Math.min(-INTRO, voice.length ? kv : 0, part.length ? kp : 0), last = Math.max(TOTAL, kv + counts[0], part.length ? kp + counts[1] : 0);
    const silent = splitDuration(0, BAR).map(value => 'z' + (value === 1 ? '' : value)).join('');
    const staves = [[], ...(has.hi ? [[]] : []), ...(has.lo ? [[]] : [])];
    for (let b = first; b < last; b++) {
      const key = keyAt(b), v = version(key), change = b === first || keyAt(b - 1) === key ? '' : `[K:${keySignature({ tonic: key, minor: false }).name}] `;
      staves[0].push(change + (b >= kv && b < kv + counts[0] ? v.sung[b - kv] : pieces('z', true, '', b * BAR, 0, BAR)));
      const inPart = b >= kp && b < kp + counts[1]; let s = 1;
      if (has.hi) staves[s++].push(change + (inPart ? v.hi[b - kp] : silent));
      if (has.lo) staves[s++].push(change + (inPart ? v.lo[b - kp] : silent));
    }
    const clef = (home.head.find(line => line.startsWith('V:1')) || 'V:1 clef=treble').replace('V:1', '').trim();
    const head = home.head.filter(line => !line.startsWith('V:') && !line.startsWith('%%score') && !line.startsWith('T:')).map(line => (line.startsWith('K:') ? `K:${keySignature({ tonic: keyAt(first), minor: false }).name}` : line));
    if (staves.length > 1) head.push(`%%score 1 ${staves.length > 2 ? '{2 3}' : '2'}`);
    head.push(`V:1 ${voice.length ? clef : 'clef=treble'}`);
    if (has.hi) head.push('V:2 clef=treble');
    if (has.lo) head.push(`V:${has.hi ? 3 : 2} clef=bass`);
    return assemble(head, staves, first, perLine(staves.length > 1 ? 3 : 4));
  }

  // Every glyph of the ABC text: where it is in the text, which staff, which grid step.
  function tokenize(meta) {
    const list = [];
    for (const bar of meta) {
      let position = 0;
      for (const t of bar.text.matchAll(TOKEN)) {
        if (t[1] === undefined) continue;
        const len = t[2] ? Number(t[2]) : 1;
        list.push({ char: bar.char + t.index, staff: bar.staff, step: bar.bar * BAR + position, len, rest: t[1] === 'z', tie: t[3] === '-' });
        position += len;
      }
    }
    return list.sort((a, b) => a.char - b.char);
  }
  function tokenIn(from, to) {
    let lo = 0, hi = tokens.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tokens[mid].char < from) lo = mid + 1; else hi = mid; }
    return tokens[lo] && tokens[lo].char < to ? tokens[lo] : null;
  }

  // How far down the page the header and the dock reach: what follows the music is kept below that.
  const clear = () => ($('dock')?.getBoundingClientRect().bottom || 220) + 16;
  let tune = null, tokens = [], shown = null, events = [], cursor = null, painted = [], currentAbc = '', view = piano ? 'score' : 'chords', drawnWidth = 0;
  // Changing the notes is a mode of its own: outside it a tap on the score only moves the music there.
  let editing = false, restPick = null;
  function render() {
    shown = piano ? engravePiano() : engraveSung();
    currentAbc = shown.abc; tokens = tokenize(shown.meta);
    paper.style.minHeight = paper.offsetHeight + 'px';
    drawnWidth = widthNow();
    tune = abcjs.renderAbc(paper, currentAbc, { responsive: 'resize', foregroundColor: 'currentColor', staffwidth: Math.min(900, drawnWidth), paddingleft: 0, paddingright: 0, add_classes: true, clickListener: clicked })[0];
    paper.style.minHeight = '';
    // Where each moment of the score is on the page.
    events = [];
    try {
      for (const e of new abcjs.TimingCallbacks(tune, {}).noteTimings || []) {
        if (e.type !== 'event' || e.left == null || !e.startCharArray) continue;
        const steps = e.startCharArray.map((c, i) => tokenIn(c, e.endCharArray ? e.endCharArray[i] : c + 1)).filter(Boolean).map(t => t.step);
        if (steps.length) events.push({ step: Math.min(...steps), left: e.left, top: e.top, height: e.height, width: e.width || 10 });
      }
      events.sort((a, b) => a.step - b.step);
    } catch { /* no cursor then */ }
    const svg = paper.querySelector('svg');
    cursor = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    cursor.setAttribute('class', 'nfn-cursor'); cursor.style.display = 'none';
    if (svg) svg.appendChild(cursor);
    drawJianpu();
    painted = []; paint(); report(); sounding = null; lastLine = null;
  }

  // ── 简谱: the sung line in numbers, set by this page itself ────────────────
  // It is written from the same strokes the staff shows, so the two never disagree. Time runs evenly across a
  // bar, which keeps the cursor and a tap simple: a place on the page is a step of the grid.
  const jianpuBox = $('jianpu'), SVG = 'http://www.w3.org/2000/svg', SIGNS = { '#': '♯', b: '♭', n: '♮' };
  let symbols = [], symbolNodes = [], numberPainted = [], numberCursor = null, numberLine = null, numberPlace = null;
  const make = (parent, name, attrs, text) => { const el = document.createElementNS(SVG, name); for (const k in attrs) el.setAttribute(k, attrs[k]); if (text != null) el.textContent = text; parent.append(el); return el; };
  // A chord or key name: its ♭ and ♯ in a symbol font, so that a Chinese page does not set them a full square wide.
  const named = (parent, attrs, text) => { const el = make(parent, 'text', attrs); for (const piece of text.split(/([♭♯])/)) if (piece) { if (piece === '♭' || piece === '♯') make(el, 'tspan', { class: 'jp-sign' }, piece); else el.append(piece); } return el; };
  function drawJianpu() {
    if (!jianpuBox || piano) return;
    jianpuBox.style.minHeight = jianpuBox.offsetHeight + 'px';
    jianpuBox.textContent = '';
    const made = buildJianpu(widthNow());
    jianpuBox.append(made.svg);
    symbols = made.symbols; symbolNodes = made.nodes; numberPlace = made.place; numberCursor = made.cursor;
    jianpuBox.style.minHeight = ''; numberPainted = []; numberLine = null;
  }
  // The numbers for a page `W` wide, as an SVG that is not on the page yet. Nothing in it is measured, so it can be built unseen.
  function buildJianpu(W) {
    const line = [];
    for (const t of tokens) {
      if (t.staff !== 0 || t.rest) continue;
      const last = line[line.length - 1];
      if (last && last.open && last.step + last.len === t.step) { last.len += t.len; last.open = t.tie; continue; }
      const top = strokeAt(0, t.step).pop();
      if (top) line.push({ step: t.step, len: t.len, pitch: top.pitch, id: top.id, open: t.tie });
    }
    // A section with next to nothing sung in it (an intro, a break) is read in the key of what follows: the few
    // notes in it are the pickup into the next line, and a singer reads them in that line's key.
    const keyOfBar = keysPerBar(), end = shown.firstBar + shown.bars, keys = new Map(), names = new Map();
    const sparse = section => line.filter(n => n.step >= section.from * BAR && n.step < section.to * BAR).length < 8;
    const nameAt = bar => {
      if (names.has(bar)) return names.get(bar);
      const section = SECTIONS.find(x => bar >= x.from && bar < x.to);
      const name = section && section.to < end && sparse(section) ? nameAt(section.to) : keyOfBar(bar);
      names.set(bar, name); return name;
    };
    const keyAt = bar => {
      const name = nameAt(bar);
      if (!keys.has(name)) {
        const tonic = TONICS.indexOf(name), own = line.filter(n => nameAt(Math.floor(n.step / BAR + 1e-9)) === name).map(n => n.pitch);
        keys.set(name, { name, tonic, base: jianpuBase(own.length ? own : line.map(n => n.pitch), tonic), minor: Boolean(sheet.key.minor) });
      }
      return keys.get(name);
    };
    const first = shown.firstBar, count = shown.bars, group = jianpuGroup(sheet.meter);
    const symbols = jianpu(line, { barSteps: BAR, group, from: first * BAR, to: (first + count) * BAR, keyAt });

    const per = W >= 860 ? 4 : W >= 600 ? 3 : 2, size = W < 420 ? 14 : 17, H = 98, BASE = 64, lines = Math.ceil(count / per);
    const barW = (W - 2) / per, inner = barW - 22, stepW = inner / BAR;
    const barOf = step => Math.floor(step / BAR + 1e-9) - first;
    const xOf = step => 1 + (barOf(step) % per) * barW + 15 + (step - (barOf(step) + first) * BAR) * stepW;
    const yOf = step => Math.floor(barOf(step) / per) * H;
    const place = { xOf, yOf, from: first * BAR, to: (first + count) * BAR, BASE };
    const svg = document.createElementNS(SVG, 'svg');
    for (const [name, value] of Object.entries({ viewBox: `0 0 ${W} ${lines * H + 6}`, role: 'img', 'aria-label': '简谱' })) svg.setAttribute(name, value);
    const back = make(svg, 'g', { class: 'jp-back' }), front = make(svg, 'g', {}), arcs = make(svg, 'g', { class: 'jp-arcs' }), hits = make(svg, 'g', {});
    for (let b = 0; b < count; b++) {
      const x = 1 + (b % per) * barW, y = Math.floor(b / per) * H;
      make(back, 'line', { x1: x, x2: x, y1: y + BASE - 17, y2: y + BASE + 5 });
      if (b % per === per - 1 || b === count - 1) make(back, 'line', { x1: x + barW, x2: x + barW, y1: y + BASE - 17, y2: y + BASE + 5 });
    }
    // Above the numbers: the key and the section, then the chords.
    const heads = new Map(), head = (step, text) => heads.set(step, [...(heads.get(step) || []), text]);
    for (let b = first; b < first + count; b++) {
      const key = keyAt(b);
      if (b === first) head(b * BAR, `1=${pretty(key.name)}  ${sheet.meter[0]}/${sheet.meter[1]}`);
      else if (keyAt(b - 1) !== key) head(b * BAR, `转 1=${pretty(key.name)}`);
    }
    for (const [step, mark] of MARKS) {
      if (step < first * BAR || step >= (first + count) * BAR) continue;
      let slot = 0;
      for (const [, label, name] of mark.matchAll(/"(\^?)([^"]*)"/g)) {
        if (label) head(Math.floor(step / BAR + 1e-9) * BAR, name);
        else named(back, { x: xOf(step) - 5 + 44 * slot++, y: yOf(step) + 31, class: 'jp-chord' }, pretty(name));
      }
    }
    for (const [step, texts] of heads) named(back, { x: xOf(step) - 14, y: yOf(step) + 13, class: 'jp-small' }, texts.join(' · '));

    const sameBeat = (a, b) => a.bar === b.bar && Math.floor((a.step - a.bar * BAR) / group) === Math.floor((b.step - b.bar * BAR) / group);
    const nodes = []; let lastDigit = null;
    symbols.forEach((s, i) => {
      const x = xOf(s.step), y = yOf(s.step) + BASE, g = make(front, 'g', {}), next = symbols[i + 1];
      nodes.push(g);
      if (s.kind === 'dash') make(g, 'text', { x, y: y - 1, 'text-anchor': 'middle', 'font-size': size }, '–');
      else if (s.kind === 'dot') make(g, 'circle', { cx: xOf(symbols[i - 1].step) + size * 0.62, cy: y - size * 0.32, r: 1.9 });
      else {
        make(g, 'text', { x, y, 'text-anchor': 'middle', 'font-size': size }, String(s.digit));
        if (s.accidental) make(g, 'text', { x: x - size * 0.52, y: y - size * 0.42, 'text-anchor': 'middle', 'font-size': size * 0.62 }, SIGNS[s.accidental]);
        if (s.dotted) make(g, 'circle', { cx: x + size * 0.62, cy: y - size * 0.32, r: 1.9 });
        for (let k = 0; k < Math.abs(s.octave); k++) make(g, 'circle', { cx: x, cy: s.octave > 0 ? y - size * 0.92 - k * 5.5 : y + 6.5 + s.lines * 4 + k * 5.5, r: 1.9 });
        for (let level = 1; level <= s.lines; level++) {
          const joined = next && next.kind !== 'dash' && next.kind !== 'dot' && next.lines >= level && sameBeat(s, next);
          const from = x - size * 0.4, to = joined ? xOf(next.step) - size * 0.4 + 0.2 : x + size * (s.dotted ? 0.85 : 0.4);
          make(g, 'rect', { x: from, y: y + 3 + (level - 1) * 4, width: to - from, height: 1.4 });
        }
        if (s.kind === 'note' && s.tied && lastDigit && lastDigit.id === s.id) {
          const a = lastDigit, top = step => yOf(step) + BASE - size * 0.92 - 3, lift = sym => (sym.octave > 0 ? sym.octave * 5.5 + 2 : 0);
          const arc = (x1, x2, yy) => make(arcs, 'path', { d: `M${x1} ${yy} Q${(x1 + x2) / 2} ${yy - Math.min(11, 5 + (x2 - x1) / 12)} ${x2} ${yy}` });
          if (yOf(a.step) === yOf(s.step)) arc(xOf(a.step), x, top(s.step) - Math.max(lift(a), lift(s)));
          else { arc(xOf(a.step), 1 + per * barW, top(a.step) - lift(a)); arc(1, x, top(s.step) - lift(s)); }
        }
        if (s.kind === 'note') lastDigit = s;
      }
      make(hits, 'rect', { x: x - stepW / 2 - (s.step % BAR === 0 ? 4 : 0), y: y - 24, width: Math.max(stepW, 6) * s.len + (s.step % BAR === 0 ? 4 : 0), height: 44, class: 'jp-hit', 'data-i': i });
    });
    // Bar numbers at the head of each line, unless a tie arrives there from the line above.
    const tiedIn = new Set(symbols.filter(s => s.kind === 'note' && s.tied && s.step % BAR === 0).map(s => s.bar - first));
    for (let b = 0; b < count; b += per) if (!tiedIn.has(b)) make(back, 'text', { x: 4, y: Math.floor(b / per) * H + BASE - 21, class: 'jp-small' }, String(b + 1));
    const cursor = make(svg, 'line', { class: 'nfn-cursor' }); cursor.style.display = 'none';
    return { svg, symbols, nodes, place, cursor, width: W, lines, lineHeight: H };
  }
  function tapJianpu(event) {
    const hit = event.target.closest && event.target.closest('[data-i]'), s = hit && symbols[Number(hit.dataset.i)];
    if (!s) return;
    if (!editing) { playFrom(timeOf(s.step)); return; }
    if (s.kind === 'rest') { selected = null; restPick = gapAt({ staff: 0, step: s.step, len: s.len }); seek(timeOf(s.step)); paint(); report(); return; }
    restPick = null; selected = s.id;
    seek(timeOf(s.start)); audition(s.pitch); paint(); report();
  }
  if (jianpuBox) listen(jianpuBox, 'click', tapJianpu);
  function paintJianpu() {
    for (const node of numberPainted) node.classList.remove('nfn-picked');
    numberPainted = [];
    if (!symbols.length) return;
    const wanted = restPick ? (restPick.staff === 0 ? s => s.kind === 'rest' && s.step >= restPick.from && s.step < restPick.to : null) : selected !== null ? s => s.kind !== 'rest' && s.id === selected : null;
    if (!wanted) return;
    symbols.forEach((s, i) => { if (wanted(s) && symbolNodes[i]) { symbolNodes[i].classList.add('nfn-picked'); numberPainted.push(symbolNodes[i]); } });
    const box = view === 'jianpu' && numberPainted[0] && numberPainted[0].getBoundingClientRect();
    if (box && (box.top < clear() || box.bottom > window.innerHeight - 40)) window.scrollBy({ top: box.top - Math.max(clear() + 60, window.innerHeight / 2), behavior: 'smooth' });
  }
  function placeJianpu(time) {
    if (!numberCursor || !numberPlace) return;
    const step = stepOf(time), { xOf, yOf, from, to, BASE } = numberPlace;
    if (step < from - 0.5 || step >= to) { numberCursor.style.display = 'none'; return; }
    const at = Math.max(from, step), x = xOf(at) - 7, y = yOf(at);
    numberCursor.style.display = ''; numberCursor.setAttribute('x1', x); numberCursor.setAttribute('x2', x); numberCursor.setAttribute('y1', y + BASE - 24); numberCursor.setAttribute('y2', y + BASE + 20);
    if (view === 'jianpu' && playing() && numberLine !== y) {
      numberLine = y; const box = numberCursor.getBoundingClientRect();
      if (box.top < clear() || box.bottom > window.innerHeight - 60) window.scrollBy({ top: box.top - clear() - 40, behavior: 'smooth' });
    }
  }

  // ── Selecting and changing a note ─────────────────────────────────────────
  function clicked(abcElem, tuneNumber, classList, analysis, drag) {
    const token = tokenIn(abcElem.startChar, abcElem.endChar);
    if (!token) return;
    if (!editing) { playFrom(timeOf(token.step)); return; }
    if (token.rest) { selected = null; restPick = gapAt(token); seek(timeOf(token.step)); paint(); report(); return; }
    restPick = null;
    const stroke = strokeAt(token.staff, token.step);
    if (!stroke.length) return;
    const index = drag && Number.isInteger(drag.index) ? Math.min(stroke.length - 1, Math.max(0, drag.index)) : stroke.length - 1;
    selected = stroke[index].id;
    seek(timeOf(stroke[index].start)); audition(stroke[index].pitch); paint(); report();
  }
  // The silence a rest belongs to: from where the stroke before it stops to where the next one starts.
  function gapAt(token) {
    let before = -Infinity, to = Infinity;
    for (const n of notes) if (staffOf(n) === token.staff) { if (n.start <= token.step && n.start > before) before = n.start; if (n.start > token.step && n.start < to) to = n.start; }
    if (to === Infinity) to = token.step + token.len;
    const ends = notes.filter(n => staffOf(n) === token.staff && n.start === before).map(n => n.start + n.len);
    return { staff: token.staff, before: ends.length ? before : null, from: ends.length ? Math.min(to, Math.max(...ends)) : token.step, to };
  }
  function paint() {
    paintJianpu();
    for (const node of painted) node.classList.remove('nfn-picked');
    painted = [];
    if (restPick && tune) {
      for (const t of tokens) if (t.rest && t.staff === restPick.staff && t.step >= restPick.from && t.step < restPick.to) {
        const element = tune.getElementFromChar(t.char);
        for (const node of element?.abselem?.elemset || []) if (node && node.classList) { node.classList.add('nfn-picked'); painted.push(node); }
      }
      return;
    }
    const note = selected === null ? null : byId(selected);
    if (!note || !tune) return;
    const staff = staffOf(note), token = tokens.find(t => t.staff === staff && t.step === note.start && !t.rest);
    if (!token) return;
    const element = tune.getElementFromChar(token.char), abs = element && element.abselem;
    if (!abs) return;
    const stroke = strokeAt(staff, note.start), index = stroke.findIndex(n => n.pitch === note.pitch);
    const head = abs.heads && abs.heads[index] && abs.heads[index].graphelem;
    const nodes = head && stroke.length > 1 ? [head] : (abs.elemset || []);
    for (const node of nodes) if (node && node.classList) { node.classList.add('nfn-picked'); painted.push(node); }
    const box = view === 'score' && nodes[0] && nodes[0].getBoundingClientRect && nodes[0].getBoundingClientRect();
    if (box && (box.top < clear() || box.bottom > window.innerHeight - 40)) window.scrollBy({ top: box.top - Math.max(clear() + 60, window.innerHeight / 2), behavior: 'smooth' });
  }
  function report() {
    const note = selected === null ? null : byId(selected), beat = 16 / sheet.meter[1];
    const place = step => `第 ${Math.floor(step / BAR) - shown.firstBar + 1} 小节第 ${Math.floor((((step % BAR) + BAR) % BAR) / beat) + 1} 拍`;
    $('status').textContent = note ? `${note.layer === 'part' ? '伴奏的 ' : ''}${noteName(note.pitch)} · ${place(note.start)} · 长 ${note.len} 格`
      : restPick ? `休止符 · ${place(restPick.from)} · 空 ${restPick.to - restPick.from} 格${restPick.before === null ? '，前面没有音' : '。点「删掉」，前面的音接着响'}`
        : '点谱上的一个音或休止符';
    const count = changes();
    $('count').textContent = count ? `已改 ${count} 处，存在这个浏览器里` : '';
    for (const button of root.querySelectorAll('[data-act]')) {
      const act = button.dataset.act;
      button.disabled = act === 'undo' ? !undo.length : act === 'redo' ? !redo.length : act === 'reset' ? !count : act === 'add' ? false : act === 'remove' ? !(note || (restPick && restPick.before !== null)) : !note;
    }
  }
  function edit(change) {
    undo.push(JSON.stringify({ notes, selected })); if (undo.length > 300) undo.shift();
    redo = [];
    change(); save(); render();
  }
  function nudge(what, by) {
    const note = selected === null ? null : byId(selected);
    if (!note) return;
    edit(() => {
      if (what === 'pitch') note.pitch = Math.min(108, Math.max(21, note.pitch + by));
      if (what === 'start') moveStart(note, by);
      if (what === 'len') note.len = Math.max(1, note.len + by);
    });
    if (what === 'pitch') audition(note.pitch);
  }
  // A note that was never played leaves no hole when it goes: the stroke before it, if it reached this note, rings on in its place.
  // Moving a note moves where it begins. A line that was joined up stays joined: the note before it ends where this
  // one now begins, and this one still lasts until the next. So a note sung a little early or late can be put right
  // without a rest opening up on either side of it. A note of a chord, or one moved past its neighbour, just moves.
  function moveStart(note, by) {
    const staff = staffOf(note), peers = notes.filter(n => n.id !== note.id && staffOf(n) === staff), to = note.start + by, end = note.start + note.len;
    let before = -Infinity, after = Infinity;
    for (const n of peers) { if (n.start < note.start && n.start > before) before = n.start; if (n.start > note.start && n.start < after) after = n.start; }
    if (peers.some(n => n.start === note.start)) { note.start = to; return; }
    if (to <= before || to >= after) {
      // It leaves its place altogether: as when a note is deleted, the stroke before it rings on there.
      const until = Math.min(end, after);
      for (const n of peers) if (n.start === before && n.start + n.len >= note.start - 1 && n.start + n.len < until) n.len = until - n.start;
      note.start = to; return;
    }
    for (const n of peers) if (n.start === before && n.start + n.len >= note.start) n.len = Math.max(1, to - n.start);
    if (end >= after) note.len = Math.max(1, after - to);
    note.start = to;
  }
  // A rest that should not be there goes the same way: the stroke before it is held until the next one.
  function fillRest() {
    const gap = restPick;
    if (!gap || gap.before === null) return;
    edit(() => {
      const stroke = notes.filter(n => staffOf(n) === gap.staff && n.start === gap.before);
      for (const n of stroke) if (n.start + n.len >= gap.from && n.start + n.len < gap.to) n.len = gap.to - n.start;
      restPick = null; selected = stroke.sort((a, b) => b.pitch - a.pitch)[0]?.id ?? null;
    });
  }
  function remove() {
    if (restPick) { fillRest(); return; }
    if (selected === null) return;
    edit(() => {
      const gone = byId(selected), staff = staffOf(gone), peers = notes.filter(n => n.id !== gone.id && staffOf(n) === staff);
      notes = notes.filter(n => n.id !== gone.id); selected = null;
      if (peers.some(n => n.start === gone.start)) return;   // the rest of its chord still sounds there
      let before = -Infinity, after = Infinity;
      for (const n of peers) { if (n.start < gone.start && n.start > before) before = n.start; if (n.start > gone.start && n.start < after) after = n.start; }
      const until = Math.min(gone.start + gone.len, after);
      for (const n of peers) if (n.start === before && n.start + n.len >= gone.start - 1 && n.start + n.len < until) n.len = until - n.start;
    });
  }
  function addNote() {
    const from = selected === null ? null : byId(selected);
    const layer = from ? from.layer : (piano ? 'main' : 'voice'), pitches = notes.filter(n => n.layer === layer).map(n => n.pitch).sort((a, b) => a - b);
    edit(() => {
      const note = { id: nextId++, start: Math.round(stepOf(now())), len: from ? from.len : 2, pitch: from ? from.pitch : (pitches[pitches.length >> 1] || 60), layer };
      notes.push(note); selected = note.id; restPick = null;
    });
    audition(byId(selected).pitch);
  }
  function undoOne() {
    if (!undo.length) return;
    redo.push(JSON.stringify({ notes, selected }));
    const state = JSON.parse(undo.pop()); notes = state.notes; selected = state.selected; restPick = null; save(); render();
  }
  function redoOne() {
    if (!redo.length) return;
    undo.push(JSON.stringify({ notes, selected }));
    const state = JSON.parse(redo.pop()); notes = state.notes; selected = state.selected; restPick = null; save(); render();
  }
  function reset() {
    if (!changes() || !confirm('把这首的修改都丢掉，回到模型扒出来的样子？')) return;
    edit(() => { notes = ORIGINAL.map(n => ({ ...n })); selected = null; restPick = null; });
  }
  function realNotes(layer) {
    return notes.filter(n => !layer || n.layer === layer).sort((a, b) => a.start - b.start || a.pitch - b.pitch).map(n => {
      const o = ORIGINAL[n.id], same = o && o.start === n.start && o.len === n.len;
      return { onset: round3(same ? ALL[n.id].onset : timeOf(n.start)), offset: round3(same ? ALL[n.id].offset : timeOf(n.start + n.len)), pitch: n.pitch };
    });
  }
  function download(name, data, type) {
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([data], { type })); link.download = name;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  }

  // ── Sound: the recording, the score played by the browser, or both ────────
  // `mode` is what plays: original (the recording), notes (the score alone), both (the score over the recording).
  // The score is played on the page's own synthesized tone, or on one of the site's recorded voices.
  // A song of the visitor's own carries its recording as a blob address; an example names a file in its folder.
  let original = SONG.audio ? new Audio(/^(blob:|https?:)/.test(SONG.audio) ? SONG.audio : base + SONG.audio) : null;
  if (original) original.preload = 'metadata';
  let mode = original ? 'both' : 'notes';
  let ctx = null, master = null, limiter = null, synthPlaying = false, t0 = 0, pausedAt = 0, voices = [], scheduledTo = 0, sounding = null, lastLine = null, dead = false;
  let voiceId = BUILT_IN, sampler = null, samplerLevel = null, loads = 0, waiting = false, lock = null;
  try { const saved = localStorage.getItem('by-ear-voice'); if (VOICES.some(v => v.id === saved)) voiceId = saved; } catch { /* the built-in voice */ }
  const isSynth = () => mode === 'notes' || !original;
  const playing = () => (isSynth() ? synthPlaying : !original.paused);
  const now = () => (isSynth() ? (synthPlaying ? Math.min(SONG.seconds, ctx.currentTime - t0) : pausedAt) : original.currentTime || 0);
  function audio() {
    musicPlays();   // an iPhone's silent switch would mute the notes otherwise
    if (!ctx) {
      ctx = audioContext(); master = ctx.createGain(); master.gain.value = 0.9;
      limiter = ctx.createDynamicsCompressor(); master.connect(limiter); limiter.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  const pitchesNow = () => [...new Set([...notes.map(n => n.pitch), ...(SONG.part ? [] : SONG.pad || []).map(n => n.pitch)])];
  const voiceNote = text => { const el = $('voice-note'); if (el) el.textContent = text; };
  function dropSampler() {
    if (sampler) { try { sampler.stop(); sampler.output.disconnect(samplerLevel); samplerLevel.disconnect(); } catch { /* already gone */ } }
    sampler = null; samplerLevel = null;
  }
  // The recorded voice with the samples these notes need; they download the first time. Resolves either way:
  // when it could not be had, the built-in tone plays.
  async function readyVoiceNow() {
    if (voiceId === BUILT_IN) { dropSampler(); voiceNote(''); return; }
    const pitches = pitchesNow();
    if (sampler && sampler.id === voiceId && readyVoice(voiceId, pitches)) return;
    const mine = ++loads; voiceNote('下载采样…');
    try {
      const voice = await loadVoice(voiceId, pitches, (loaded, total) => { if (mine === loads) voiceNote(total ? `下载采样 ${loaded}/${total}` : '下载采样…'); });
      if (mine !== loads || dead) return;
      dropSampler(); audio();
      samplerLevel = ctx.createGain(); samplerLevel.gain.value = voice.gain; voice.output.connect(samplerLevel); samplerLevel.connect(master);
      sampler = voice; voiceNote('');
    } catch { if (mine === loads) { dropSampler(); voiceNote('没加载出来，先用合成音'); } }
  }
  function sound(pitch, when, seconds, level) {
    const start = Math.max(when, ctx.currentTime), end = start + Math.max(0.08, seconds);
    if (sampler) { try { sampler.start(pitch, start, end - start, level < 0.15); return; } catch { /* the tone below */ } }
    const f = 440 * 2 ** ((pitch - 69) / 12), gain = ctx.createGain(), low = ctx.createOscillator(), high = ctx.createOscillator(), mix = ctx.createGain();
    low.type = 'triangle'; low.frequency.value = f; high.type = 'sine'; high.frequency.value = 2 * f; mix.gain.value = 0.25;
    gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(level, start + 0.008);
    gain.gain.setTargetAtTime(level * 0.35, start + 0.008, 0.5); gain.gain.setTargetAtTime(0, end, 0.06);
    low.connect(gain); high.connect(mix); mix.connect(gain); gain.connect(master);
    low.start(start); high.start(start); low.stop(end + 0.5); high.stop(end + 0.5);
    voices.push({ gain, low, high, end: end + 0.5 });
  }
  function hush() {
    if (ctx) for (const v of voices) { try { v.gain.gain.cancelScheduledValues(ctx.currentTime); v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02); v.low.stop(ctx.currentTime + 0.15); v.high.stop(ctx.currentTime + 0.15); } catch { /* already over */ } }
    if (sampler) { try { sampler.stop(); } catch { /* nothing sounding */ } }
    voices = []; scheduledTo = now();
  }
  function audition(pitch) { audio(); sound(pitch, ctx.currentTime, 0.4, 0.22); }
  function schedule() {
    if (!playing() || mode === 'original') return;
    audio();
    // A note nobody has moved sounds when it was played, not on the grid it is written on: a rolled chord stays
    // rolled, a fast run keeps its notes apart. Only a note that was moved or added takes the grid's time.
    if (!sounding) sounding = [...notes.map(n => {
      const o = ORIGINAL[n.id], kept = o && o.start === n.start, on = kept ? ALL[n.id].onset : timeOf(n.start);
      return { on, off: kept && o.len === n.len ? ALL[n.id].offset : Math.max(on + 0.08, timeOf(n.start + n.len)), pitch: n.pitch, level: n.layer === 'part' ? 0.13 : 0.2 };
    }),
      ...(SONG.part ? [] : SONG.pad || []).map(n => ({ on: n.onset, off: n.offset, pitch: n.pitch, level: 0.05 }))];
    const at = now(), horizon = at + 0.5;
    for (const s of sounding) if (s.on >= scheduledTo && s.on < horizon) sound(s.pitch, ctx.currentTime + (s.on - at), s.off - s.on, s.level);
    scheduledTo = horizon; voices = voices.filter(v => v.end > ctx.currentTime);
  }
  const timer = setInterval(schedule, 100);
  function show() {
    const on = playing();
    root.querySelectorAll('[data-mode]').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.mode === mode)); if (b.dataset.mode !== 'notes') { b.disabled = !original; b.title = original ? '' : '这首没有带原声录音，只能听扒出来的'; } });
    $('play').textContent = waiting ? '… 取消' : on ? '❚❚ 暂停' : '▶ 播放';
    // The voice is what the notes are played on: with only the recording playing there is nothing to choose.
    $('voice').disabled = mode === 'original'; $('voice').title = mode === 'original' ? '原声是录音本身，选「扒出来的」或「一起」才用得上音色' : '';
    // A score on a music stand: the screen stays awake while it plays.
    if (on && !lock && navigator.wakeLock) navigator.wakeLock.request('screen').then(held => { if (playing() && !dead) lock = held; else held.release(); }, () => {});
    if (!on && lock) { lock.release().catch(() => {}); lock = null; }
  }
  function begin() {
    if (isSynth()) { audio(); if (pausedAt >= SONG.seconds - 0.3) pausedAt = 0; t0 = ctx.currentTime - pausedAt; synthPlaying = true; scheduledTo = pausedAt; show(); }
    else { if (original.ended || original.currentTime > SONG.seconds - 0.3) original.currentTime = 0; scheduledTo = original.currentTime; original.play().then(show, show); }
  }
  function start() {
    window.dispatchEvent(new Event(SONG_PLAYS));   // the page's other sound, a stretch being auditioned, gives way
    audio();   // a tap has to wake the audio clock before anything is waited for
    if (mode === 'original' || voiceId === BUILT_IN || (sampler && sampler.id === voiceId && readyVoice(voiceId, pitchesNow()))) { begin(); return; }
    waiting = true; show();
    readyVoiceNow().then(() => { if (!waiting || dead) return; waiting = false; begin(); });
  }
  function stop() {
    waiting = false;
    if (isSynth()) { pausedAt = now(); synthPlaying = false; } else original.pause();
    hush(); show();
  }
  const toggle = () => (playing() || waiting ? stop() : start());
  function seek(time) {
    time = Math.max(0, Math.min(SONG.seconds - 0.2, time));
    if (isSynth()) { pausedAt = time; if (synthPlaying) t0 = ctx.currentTime - time; }
    else { const a = original; if (a.readyState >= 1) a.currentTime = time; else a.addEventListener('loadedmetadata', () => { a.currentTime = time; }, { once: true }); }
    hush(); scheduledTo = time;
  }
  // A tap on the song (a section, a bar, a place in the score) plays it from there, as the roll does for a short clip.
  function playFrom(time) { seek(time); if (!playing() && !waiting) start(); }
  function setMode(next) {
    if (next === mode || (next !== 'notes' && !original)) return;
    const at = now(), was = playing() || waiting;
    if (was) stop();
    mode = next; seek(at);
    if (was) start(); else show();
  }
  function setVoice(id) {
    voiceId = id;
    try { localStorage.setItem('by-ear-voice', id); } catch { /* not remembered */ }
    const was = playing() && mode !== 'original', at = now();
    if (was) stop();
    readyVoiceNow().then(() => { if (was && !dead && !playing()) { seek(at); start(); } });
  }
  if (original) {
    listen(original, 'ended', () => { hush(); show(); });
    // No recording on this machine: the score alone still plays.
    listen(original, 'error', () => { const at = now(); original = null; mode = 'notes'; pausedAt = at; show(); });
  }

  // ── The timeline: the song's sections, and where the music is in them ─────
  // One strip is both: a tap on a section starts it from its beginning, a drag moves through the song.
  const timeline = $('timeline'), sectionCells = []; let playhead = null, liveSection = null, scrub = null;
  function drawTimeline() {
    timeline.textContent = '';
    for (const section of SECTIONS) {
      const cell = document.createElement('span'); cell.className = classes.section; cell.textContent = section.label;
      cell.style.left = (section.start / SONG.seconds * 100) + '%'; cell.style.width = (Math.max(0, Math.min(SONG.seconds, section.end) - section.start) / SONG.seconds * 100) + '%';
      timeline.append(cell); sectionCells.push({ section, cell });
    }
    playhead = document.createElement('i'); playhead.className = classes.playhead; timeline.append(playhead);
    timeline.setAttribute('aria-valuemax', String(Math.round(SONG.seconds)));
  }
  const timeAt = event => { const box = timeline.getBoundingClientRect(); return Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width))) * SONG.seconds; };
  listen(timeline, 'pointerdown', event => { scrub = { x: event.clientX, moved: false }; try { timeline.setPointerCapture(event.pointerId); } catch { /* an old browser */ } });
  listen(timeline, 'pointermove', event => { if (!scrub) return; if (Math.abs(event.clientX - scrub.x) > 6) scrub.moved = true; if (scrub.moved) seek(timeAt(event)); });
  listen(timeline, 'pointerup', event => {
    if (!scrub) return;
    const moved = scrub.moved; scrub = null;
    if (moved) return;
    const at = timeAt(event), section = SECTIONS.find(x => at >= x.start && at < x.end);
    playFrom(section ? section.start : at);
  });
  listen(timeline, 'pointercancel', () => { scrub = null; });

  // ── The chords, bar by bar ────────────────────────────────────────────────
  let shapes = false, liveBar = null; const barCells = new Map();
  function drawChords() {
    const sheetBox = $('chords');
    if (piano || !sheetBox) return;
    sheetBox.textContent = ''; barCells.clear(); liveBar = null;
    // What each bar holds: the chords that begin in it, or the one still sounding.
    const begins = new Map(); let last = null;
    for (const chord of SONG.chords) {
      const at = Math.max(-INTRO * BAR, Math.round((chord.start - ORIGIN) / STEP / 4) * 4), bar = Math.floor(at / BAR);
      if (chord.chord === last) continue; last = chord.chord;
      (begins.get(bar) || begins.set(bar, []).get(bar)).push(chord.chord === 'N' ? null : chord.chord);
    }
    let carry = null;
    for (const section of SECTIONS) {
      const title = document.createElement('h3'); title.className = classes.sectionName; title.textContent = `${section.label} · ${clock(section.start)}`;
      const grid = document.createElement('div'); grid.className = classes.bars;
      for (let b = section.from; b < section.to; b++) {
        const own = begins.get(b) || [], names = own.filter(Boolean), cell = document.createElement('button'); cell.type = 'button'; cell.className = classes.barCell;
        const list = names.length ? names : [carry];
        for (const name of list) { const span = document.createElement('span'); span.textContent = name ? pretty(shapes ? SONG.shapes[name] || name : name) : '—'; if (!names.length) span.className = classes.held; cell.append(span); }
        if (own.length) carry = own[own.length - 1];
        cell.addEventListener('click', () => playFrom(timeOf(b * BAR))); grid.append(cell); barCells.set(b, cell);
      }
      if (section.to > section.from) sheetBox.append(title, grid);
    }
    root.querySelectorAll('[data-shape]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.shape === 'capo') === shapes)));
  }
  function follow(at) {
    playhead.style.left = (Math.min(1, at / SONG.seconds) * 100) + '%';
    timeline.setAttribute('aria-valuenow', String(Math.round(at))); timeline.setAttribute('aria-valuetext', clock(at));
    if (piano) return;
    const bar = Math.floor(stepOf(at) / BAR + 1e-6);
    if (bar !== liveBar) {
      barCells.get(liveBar)?.removeAttribute('data-now'); barCells.get(bar)?.setAttribute('data-now', ''); liveBar = bar;
      const box = view === 'chords' && playing() && barCells.get(bar)?.getBoundingClientRect();
      if (box && (box.top < clear() || box.bottom > window.innerHeight - 30)) window.scrollBy({ top: box.top - clear() - 40, behavior: 'smooth' });
    }
    const here = sectionCells.find(({ section }) => at >= section.start && at < section.end) || null;
    if (here !== liveSection) { liveSection?.cell.removeAttribute('data-now'); here?.cell.setAttribute('data-now', ''); liveSection = here; }
  }
  // What is on show: the chords, the numbers or the staff, and on the last two whether the notes are being changed.
  function arrange() {
    root.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    root.querySelectorAll('[data-panel]').forEach(panel => panel.classList.toggle(classes.offstage, panel.dataset.panel !== view));
    root.querySelectorAll('[data-only]').forEach(el => { const only = el.dataset.only; if (only === 'notes') { el.style.visibility = view === 'chords' ? 'hidden' : ''; return; } el.hidden = only === 'edit' ? !(editing && view !== 'chords') : only !== view; });
    $('edit').setAttribute('aria-pressed', String(editing)); $('edit').textContent = editing ? '完成修改' : '修改音符';
    root.toggleAttribute('data-editing', editing && view !== 'chords');
  }
  function setView(next) { view = next; arrange(); }
  function setEditing(on) { editing = on; if (!on) { selected = null; restPick = null; } arrange(); paint(); report(); }

  // ── The cursor on the score ───────────────────────────────────────────────
  function place(time) {
    if (!cursor || !events.length) return;
    const step = stepOf(time);
    let lo = 0, hi = events.length - 1;
    if (step < events[0].step - 0.5) { cursor.style.display = 'none'; return; }
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (events[mid].step <= step) lo = mid; else hi = mid - 1; }
    const here = events[lo], next = events[lo + 1];
    const part = next ? Math.min(1, Math.max(0, (step - here.step) / Math.max(1e-6, next.step - here.step))) : 0;
    const x = next && next.top === here.top ? here.left + part * (next.left - here.left) : here.left + part * (here.width + 16);
    cursor.style.display = ''; cursor.setAttribute('x1', x); cursor.setAttribute('x2', x); cursor.setAttribute('y1', here.top - 6); cursor.setAttribute('y2', here.top + here.height + 6);
    if (view === 'score' && playing() && lastLine !== here.top) {
      lastLine = here.top; const box = cursor.getBoundingClientRect();
      if (box.top < clear() || box.bottom > window.innerHeight - 60) window.scrollBy({ top: box.top - clear() - 30, behavior: 'smooth' });
    }
  }
  let frame = 0;
  function tick() {
    if (dead) return;
    const at = now();
    if (isSynth() && synthPlaying && at >= SONG.seconds) stop();
    $('clock').textContent = clock(at) + ' / ' + clock(SONG.seconds);
    place(at); placeJianpu(at); follow(at);
    frame = requestAnimationFrame(tick);
  }
  // The dock sits right under the site's header, however tall that is on this screen.
  const underHeader = () => { const header = document.querySelector('.site-header'); if (header) root.style.setProperty('--dock-top', header.offsetHeight + 'px'); };
  underHeader(); listen(window, 'resize', underHeader);
  // The page was turned or resized: the score is set again for the width it now has.
  let again = 0;
  const watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    clearTimeout(again);
    again = setTimeout(() => { if (!dead && Math.abs(widthNow() - drawnWidth) > 40) render(); }, 250);
  }) : null;
  watcher?.observe(paper);

  // ── Controls ──────────────────────────────────────────────────────────────
  const ACTS = { up: () => nudge('pitch', 1), down: () => nudge('pitch', -1), left: () => nudge('start', -1), right: () => nudge('start', 1),
    shorter: () => nudge('len', -1), longer: () => nudge('len', 1), remove, add: addNote, undo: undoOne, redo: redoOne, reset };
  listen($('play'), 'click', toggle);
  root.querySelectorAll('[data-mode]').forEach(b => listen(b, 'click', () => setMode(b.dataset.mode)));
  root.querySelectorAll('[data-view]').forEach(b => listen(b, 'click', () => setView(b.dataset.view)));
  root.querySelectorAll('[data-shape]').forEach(b => listen(b, 'click', () => { shapes = b.dataset.shape === 'capo'; drawChords(); }));
  root.querySelectorAll('[data-act]').forEach(b => listen(b, 'click', () => ACTS[b.dataset.act]()));
  listen($('edit'), 'click', () => setEditing(!editing));
  $('voice').value = voiceId;
  listen($('voice'), 'change', () => setVoice($('voice').value));
  listen($('save-notes'), 'click', () => {
    download(`${SONG.key}-${piano ? 'notes' : 'melody'}-edited.json`, JSON.stringify(realNotes(piano ? 'main' : 'voice'), null, 1), 'application/json');
    if (SONG.part) setTimeout(() => download(`${SONG.key}-piano-edited.json`, JSON.stringify(realNotes('part'), null, 1), 'application/json'), 400);
  });
  listen($('save-abc'), 'click', () => download(`${SONG.key}-edited.abc`, currentAbc, 'text/plain'));
  // The sheet on show, to keep: pages as a PDF or as pictures (song-export.js). It is set again for a full-width
  // page, whatever this screen is, so a phone gets the same sheet as a desk.
  function sheetSource() {
    const facts = [view === 'chords' ? '和弦谱' : view === 'jianpu' ? '简谱' : '五线谱', `${Math.round(sheet.tempo)} 拍/分`, `${sheet.meter[0]}/${sheet.meter[1]} 拍`];
    if (view === 'chords') {
      if (shapes && SONG.capo) facts.push(`吉他变调夹 ${SONG.capo} 品，按下面的指型`);
      const sections = [];
      for (const child of $('chords').children) {
        if (child.tagName === 'H3') sections.push({ title: child.textContent, cells: [] });
        else for (const cell of child.children) sections[sections.length - 1]?.cells.push([...cell.children].map(span => ({ text: span.textContent, held: span.className !== '' })));
      }
      return { facts, kind: 'chords', sections };
    }
    if (view === 'jianpu') {
      const made = buildJianpu(900);
      return { facts, kind: 'svg', svg: made.svg, width: made.width, numbers: true, rows: Array.from({ length: made.lines }, (_, i) => [i * made.lineHeight, (i + 1) * made.lineHeight + (i === made.lines - 1 ? 6 : 0)]) };
    }
    // The staff is engraved once more off the page, for a 900-wide sheet, and cut between its systems.
    setWidth = 900;
    let made; try { made = piano ? engravePiano() : engraveSung(); } finally { setWidth = 0; }
    const holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;left:-10000px;top:0;width:900px;visibility:hidden';
    root.append(holder);
    try {
      abcjs.renderAbc(holder, made.abc, { foregroundColor: '#111111', staffwidth: 900, paddingleft: 0, paddingright: 0, add_classes: true });
      const svg = holder.querySelector('svg'), width = parseFloat(svg.getAttribute('width')) || 900, height = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
      const boxes = [...svg.querySelectorAll('.abcjs-staff-wrapper')].map(g => g.getBBox()).map(b => [b.y, b.y + b.height]).sort((a, b) => a[0] - b[0]);
      const rows = boxes.map((box, i) => [i ? (boxes[i - 1][1] + box[0]) / 2 : 0, i + 1 < boxes.length ? (box[1] + boxes[i + 1][0]) / 2 : height]);
      return { facts, kind: 'svg', svg, width, numbers: false, rows: rows.length ? rows : [[0, height]] };
    } finally { holder.remove(); }
  }
  async function keep(what) {
    const note = $('keep-note'), buttons = root.querySelectorAll('[data-keep]');
    buttons.forEach(b => { b.disabled = true; }); note.textContent = '正在排版…'; note.onclick = null; note.removeAttribute('role');
    try {
      const { exportSheet, hand } = await import('./song-export.js');
      const files = await exportSheet(what, { title: SONG.title, name: SONG.key, ...sheetSource() }, (done, all) => { note.textContent = `正在排版… 第 ${done} / ${all} 页`; });
      const size = files.reduce((sum, f) => sum + f.size, 0), label = `${what === 'pdf' ? 'PDF' : files.length + ' 张图'}排好了（${(size / 1e6).toFixed(1)} MB）`;
      // On a touch screen the files go through the share sheet (存到文件、存到照片), which has to be opened by a tap of its own.
      if (window.matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files })) {
        note.textContent = label + '：点这里保存'; note.setAttribute('role', 'button'); note.onclick = () => hand(files, SONG.title, true);
      } else { hand(files, SONG.title, false); note.textContent = label + '，已下载'; }
    } catch (error) { console.error(error); note.textContent = '没排出来，再试一次。'; }
    buttons.forEach(b => { b.disabled = false; });
  }
  root.querySelectorAll('[data-keep]').forEach(b => listen(b, 'click', () => keep(b.dataset.keep)));
  listen($('save-midi'), 'click', () => download(`${SONG.key}-edited.mid`, toMidi(realNotes(), { tempo: sheet.tempo, instrument: 'piano' }), 'audio/midi'));
  const keyed = target => Boolean(target.matches && target.matches('button:focus-visible, a:focus-visible, summary:focus-visible'));
  listen(window, 'keydown', event => {
    const target = event.target, inside = root.contains(target), field = target.matches && target.matches('input, textarea, select');
    // The rest of the page keeps its own keys: these are taken only here, or when nothing else has the focus.
    if (field || !(inside || target === document.body)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { if (editing) { event.preventDefault(); if (event.shiftKey) redoOne(); else undoOne(); } return; }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') { if (editing) { event.preventDefault(); redoOne(); } return; }
    if (event.metaKey || event.ctrlKey) return;
    const picked = editing && view !== 'chords' && selected !== null, gap = editing && view !== 'chords' && restPick;
    // Space plays and pauses, except on a control the keyboard itself moved to: there it presses that control.
    if (event.key === ' ') { if (keyed(target)) return; event.preventDefault(); toggle(); }
    else if (event.key === 'Escape') { if (selected !== null || restPick) { selected = null; restPick = null; paint(); report(); } else if (editing) setEditing(false); }
    else if (picked && event.key === 'ArrowUp') { event.preventDefault(); nudge('pitch', event.shiftKey ? 12 : 1); }
    else if (picked && event.key === 'ArrowDown') { event.preventDefault(); nudge('pitch', event.shiftKey ? -12 : -1); }
    else if (picked && event.key === 'ArrowLeft') { event.preventDefault(); nudge(event.altKey ? 'len' : 'start', -1); }
    else if (picked && event.key === 'ArrowRight') { event.preventDefault(); nudge(event.altKey ? 'len' : 'start', 1); }
    else if ((picked || gap) && (event.key === 'Backspace' || event.key === 'Delete')) { event.preventDefault(); remove(); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); seek(now() - 5); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); seek(now() + 5); }
    else if (event.key.toLowerCase() === 'a' && !event.altKey && editing && view !== 'chords') addNote();
  });
  // A focused button would also take the space bar as a click when the key comes up.
  listen(window, 'keyup', event => { if (event.key === ' ' && root.contains(event.target) && !keyed(event.target)) event.preventDefault(); });
  // What the browser checks read: the editor's state as it is. Nothing is changed through it.
  window.scoreDebug = () => ({ abc: currentAbc, selected, note: selected === null ? null : byId(selected), rest: restPick, notes: notes.length, changes: changes(), redo: redo.length, events: events.length, tokens: tokens.length, time: now(), playing: playing(), cursor: cursor && cursor.style.display !== 'none' ? Number(cursor.getAttribute('x1')) : null, picked: painted.length, mode, view, editing, bars: barCells.size, liveBar, voice: voiceId, sampled: Boolean(sampler), lines: paper.querySelectorAll('.abcjs-staff-wrapper').length, width: drawnWidth,
    sounds: sounding ? sounding.slice(0, 6).map(x => round3(x.on)) : null, numbers: symbols.length, numbersPicked: numberPainted.length, numbersText: symbols.slice(0, 400).map(s => (s.kind === 'dash' ? '-' : s.kind === 'dot' ? '.' : (s.tied ? '~' : '') + s.accidental + s.digit + (s.octave > 0 ? "'".repeat(s.octave) : ','.repeat(-s.octave)) + '_'.repeat(s.lines) + (s.dotted ? '.' : ''))).join(' ') });
  drawTimeline(); drawChords(); arrange(); render(); show(); tick();

  // The page stops everything that sounds before it records, auditions or starts a run: this too.
  listen(window, SONG_STOP, () => { if (playing() || waiting) stop(); });

  return () => {
    dead = true; clearInterval(timer); clearTimeout(again); cancelAnimationFrame(frame); watcher?.disconnect(); loads++;
    try { if (playing() || waiting) stop(); } catch { /* nothing was sounding */ }
    if (lock) { lock.release().catch(() => {}); lock = null; }
    if (original) { original.pause(); original.removeAttribute('src'); }
    dropSampler();
    if (master) { try { master.disconnect(); limiter.disconnect(); } catch { /* never connected */ } }
    for (const undoIt of undoers) undoIt();
    delete window.scoreDebug;
  };
}
