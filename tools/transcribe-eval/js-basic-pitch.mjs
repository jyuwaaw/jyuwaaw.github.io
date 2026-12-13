// Runs the same Basic Pitch build the page ships, in Node, so its notes can be
// scored next to the Python reference implementation ("对拍").
//
//   node tools/transcribe-eval/js-basic-pitch.mjs <clips dir> <out dir>
//
// <clips dir> holds 22.05 kHz mono float32 files named <id>.f32, made with
//   ffmpeg -i <id>.wav -ac 1 -ar 22050 -f f32le <id>.f32
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tf from '@tensorflow/tfjs';
import { BasicPitch } from '@spotify/basic-pitch';
import { detectNotes } from '../../lib/transcribe-detect.mjs';

const [clipsDir, outDir] = process.argv.slice(2);
if (!clipsDir || !outDir) throw new Error('usage: js-basic-pitch.mjs <clips dir> <out dir>');

const modelDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/models/basic-pitch');
const manifest = JSON.parse(await readFile(path.join(modelDir, 'model.json'), 'utf8'));
const weights = await readFile(path.join(modelDir, manifest.weightsManifest[0].paths[0]));
const model = tf.loadGraphModel(tf.io.fromMemory({
  modelTopology: manifest.modelTopology,
  weightSpecs: manifest.weightsManifest[0].weights,
  weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
}));
const basicPitch = new BasicPitch(model);

await mkdir(outDir, { recursive: true });
for (const file of (await readdir(clipsDir)).filter(name => name.endsWith('.f32')).sort()) {
  const raw = await readFile(path.join(clipsDir, file));
  const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const started = Date.now();
  const notes = await detectNotes(basicPitch, samples);
  const id = path.basename(file, '.f32');
  await writeFile(path.join(outDir, id + '.json'), JSON.stringify(notes.map(([onset, offset, pitch, amp]) => ({ onset, offset, pitch, amp }))));
  console.log(id, notes.length, 'notes', ((Date.now() - started) / 1000).toFixed(1) + 's');
}
