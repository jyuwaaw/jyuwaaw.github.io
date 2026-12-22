// A whole-piece run's notes.json and meta.json -> a piece for the library:
// public/transcribe/library/<slug>.json, and the numbers its line in
// lib/transcribe-library.mjs needs.
//   node tools/transcribe-eval/library-piece.mjs <run dir> <slug> [--from <s> --to <s> [--bar-line <s>]]
// --from and --to keep only that stretch of the piece; --bar-line is the time
// of a bar line in or near it, when the stretch is far from the first one.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { TECHNIQUES } from '../../lib/transcribe.mjs';
import { excerptOf, pieceResult } from '../../lib/transcribe-library.mjs';

const { values, positionals: [run, slug] } = parseArgs({ allowPositionals: true, options: { from: { type: 'string' }, to: { type: 'string' }, 'bar-line': { type: 'string' } } });
if (!run || !slug) throw new Error('usage: library-piece.mjs <run dir> <slug> [--from <s> --to <s> [--bar-line <s>]]');
const read = name => JSON.parse(readFileSync(`${run}/${name}`, 'utf8'));
const raw = read('notes.json'), meta = read('meta.json');
const round3 = value => Math.round(value * 1000) / 1000;
const guitar = Array.isArray(meta.tuning);
let data = {
  seconds: Math.ceil(Math.max(...raw.map(note => note.offset))),
  sheet: { tempo: meta.tempo_bpm, meter: [meta.meter_beats, meta.meter_unit], key: { tonic: meta.key_tonic, minor: meta.key_mode === 'minor' }, downbeat: round3(meta.first_downbeat) },
  ...(guitar ? { tab: { tuning: meta.tuning, capo: meta.capo || 0 } } : {}),
  ...(meta.pedal?.length ? { pedal: meta.pedal.map(([down, up]) => [round3(down), round3(up)]) } : {}),
  notes: raw.map(note => [round3(note.onset), round3(note.offset), Math.round(note.pitch),
    ...(guitar && note.string ? [note.string, Math.max(0, TECHNIQUES.indexOf(note.how))] : [])])
    .sort((a, b) => a[0] - b[0] || a[2] - b[2]),
};
if (values.from !== undefined) {
  data = excerptOf(data, Number(values.from), Number(values.to), values['bar-line'] === undefined ? {} : { barLine: Number(values['bar-line']) });
}
const out = new URL(`../../public/transcribe/library/${slug}.json`, import.meta.url);
writeFileSync(out, JSON.stringify(data));
const shown = pieceResult({ title: slug, instrument: guitar ? 'guitar' : 'piano' }, data);
console.log(`${slug}: seconds: ${data.seconds}, notes: ${data.notes.length}` + (values.from !== undefined ? `, part: [${values.from}, ${values.to}]` : '')
  + ` · ${shown.tab ? `${shown.notes.filter(note => note.string).length} on a string` : 'no fingering'} · ${JSON.stringify(data.sheet)} · ${readFileSync(out).length} bytes`);
