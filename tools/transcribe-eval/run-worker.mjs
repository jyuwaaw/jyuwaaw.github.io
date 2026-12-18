// The deployed pipeline end to end, against the real model, from the command
// line: Basic Pitch (the page's build) -> the Worker's /transcribe -> poll ->
// corrected notes. Opt-in: every clip is one paid model call.
//
//   node --env-file=.env.local tools/transcribe-eval/run-worker.mjs <clip.wav> <guitar|piano|other> <out.json> [quick|deep] [effort]
//
// Needs ffmpeg. Writes [{onset, offset, pitch}] for score.py, and prints what
// the model did and the token usage. A deep run is about a dollar; on a guitar
// its notes carry string, fret and technique, and the .meta.json the tuning and capo.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tf from '@tensorflow/tfjs';
import { BasicPitch } from '@spotify/basic-pitch';
import worker from '../../workers/homescreen/index.mjs';
import { detectNotes, DETECT_SAMPLE_RATE } from '../../lib/transcribe-detect.mjs';
import { MAX_SECONDS, UPLOAD_SAMPLE_RATE, applyCorrections } from '../../lib/transcribe.mjs';

const [clip, instrument, outPath, mode = 'quick', effort = mode === 'deep' ? 'high' : 'medium'] = process.argv.slice(2);
if (!clip || !instrument || !outPath) throw new Error('usage: run-worker.mjs <clip.wav> <guitar|piano|other> <out.json> [quick|deep] [effort]');
if (!process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY (node --env-file=.env.local …).');

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-t', String(MAX_SECONDS), '-i', clip, '-ac', '1', ...args, '-'],
  { maxBuffer: 64 * 1024 * 1024 });
const raw = ffmpeg('-ar', String(DETECT_SAMPLE_RATE), '-f', 'f32le');
const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
// ffmpeg cannot seek back on a pipe to fill in the sizes, so write the header here.
const pcm = ffmpeg('-ar', String(UPLOAD_SAMPLE_RATE), '-f', 's16le');
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(UPLOAD_SAMPLE_RATE, 24);
header.writeUInt32LE(UPLOAD_SAMPLE_RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
const audio = 'data:audio/wav;base64,' + Buffer.concat([header, pcm]).toString('base64');

const modelDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/models/basic-pitch');
const manifest = JSON.parse(await readFile(path.join(modelDir, 'model.json'), 'utf8'));
const weights = await readFile(path.join(modelDir, manifest.weightsManifest[0].paths[0]));
const basicPitch = new BasicPitch(tf.loadGraphModel(tf.io.fromMemory({
  modelTopology: manifest.modelTopology, weightSpecs: manifest.weightsManifest[0].weights,
  weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
})));
const notes = await detectNotes(basicPitch, samples);
console.log(`${path.basename(clip)}: ${notes.length} candidates, upload ${(audio.length / 1e6).toFixed(2)} MB, ${mode}, effort ${effort}`);

const origin = 'https://jyuwaaw.github.io';
const allow = { limit: async () => ({ success: true }) };
const env = { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: process.env.OPENAI_API_KEY, REVIEW_LIMIT: allow, POLL_LIMIT: allow,
  TRANSCRIBE_DAILY_LIMIT: '1', TRANSCRIBE_DEEP_DAILY_LIMIT: '1', TRANSCRIBE_EFFORT: effort, TRANSCRIBE_DEEP_EFFORT: effort,
  // The daily cap is not what is being checked here.
  QUADRANT_DB: { prepare: () => ({ bind: () => ({ first: async () => ({ calls: 1 }) }) }) } };
const post = async (route, body) => {
  const response = await worker.fetch(new Request('https://w.test' + route, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  return [response.status, await response.json()];
};

const started = Date.now();
const [startStatus, job] = await post('/transcribe', { audio, instrument, notes, mode });
if (startStatus !== 202) throw new Error(`start failed: ${startStatus} ${JSON.stringify(job)}`);
let answer;
for (;;) {
  await new Promise(resolve => setTimeout(resolve, mode === 'deep' ? 10000 : 4000));
  const [status, body] = await post('/transcribe/result', { id: job.id, count: notes.length });
  if (status !== 200) throw new Error(`result failed: ${status} ${JSON.stringify(body)}`);
  if (body.state === 'done') { answer = body; break; }
}
const seconds = ((Date.now() - started) / 1000).toFixed(0);
const fixed = answer.mode === 'deep' ? answer.notes : applyCorrections(notes, answer);
await mkdir(path.dirname(outPath), { recursive: true });
// A deep run on a guitar also says where each note is played; score-tab.py reads that.
await writeFile(outPath, JSON.stringify(fixed.map(({ onset, offset, pitch, string, fret, how, artificial }) => ({ onset, offset, pitch, ...(string ? { string, fret, how, ...(artificial ? { artificial } : {}) } : {}) }))));
await writeFile(outPath.replace(/\.json$/, '.meta.json'), JSON.stringify({ ...answer, notes: undefined, seconds: Number(seconds), rows: notes }));
console.log(answer.mode === 'deep' ? `${seconds}s: ${fixed.length} notes of its own` + (answer.tab ? `, tuning ${answer.tab.tuning.join(' ')}, capo ${answer.tab.capo}, ${fixed.filter(n => n.string).length} with a string` : '')
  : `${seconds}s: removed ${answer.remove.length}, changed ${answer.change.length}, added ${answer.add.length} -> ${fixed.length} notes`);
console.log(`${answer.tempo} bpm, ${answer.meter.join('/')}, ${answer.key.tonic} ${answer.key.minor ? 'minor' : 'major'}, downbeat ${answer.downbeat}s: ${answer.summary}`);
