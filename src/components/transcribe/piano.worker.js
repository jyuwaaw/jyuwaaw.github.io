// Runs the piano model off the page's thread: fetches its files, runs the
// network on the graphics card through ONNX Runtime Web, and does the rest
// (lib/transcribe-piano.mjs) in plain JavaScript. One recording a worker: the
// page ends it afterwards, which is what gives the memory back.
import {
  FRAMES, SEGMENT_SAMPLES, WIDTH, chooseIntervals, intervalRows, pianoJoiner, pianoSegments, segmentNotes,
} from '@/lib/transcribe-piano.mjs';
import { pianoFrontEnd } from '@/lib/transcribe-piano-front.mjs';

const MODEL = '/models/transkun/';
// Copied out of node_modules by scripts/prepare-piano.mjs. Loaded by address,
// not bundled: the runtime looks for its loader next to itself.
const RUNTIME = '/vendor/ort/';
// The two large downloads and about how many bytes each is: the network and the runtime's WebAssembly.
const NETWORK = ['net.onnx', 28e6];
const ENGINE = ['ort-wasm-simd-threaded.asyncify.wasm', 29e6];

// A file's bytes, saying how far along it is as it arrives. `about` is its
// size, used when the server does not say or sends it compressed: the length
// it gives then is not that of the bytes counted here.
async function download(url, onPart = () => {}, about = 0) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const length = (!response.headers.get('content-encoding') && Number(response.headers.get('content-length'))) || about;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (length) onPart(Math.min(1, got / length));
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

self.onmessage = async ({ data: { samples, provider } }) => {
  const say = (stage, done) => self.postMessage({ type: 'progress', stage, done });
  try {
    say('download', 0);
    const ort = await import(/* @vite-ignore */ new URL(RUNTIME + 'ort.webgpu.min.mjs', self.location.origin).href);
    ort.env.wasm.wasmPaths = new URL(RUNTIME, self.location.origin).href;
    ort.env.wasm.numThreads = 1;
    const got = [0, 0];
    const part = i => done => { got[i] = done; say('download', (got[0] * NETWORK[1] + got[1] * ENGINE[1]) / (NETWORK[1] + ENGINE[1])); };
    const [net, engine, head, tables] = await Promise.all([
      download(MODEL + NETWORK[0], part(0), NETWORK[1]),
      download(RUNTIME + ENGINE[0], part(1), ENGINE[1]),
      download(MODEL + 'head.onnx'),
      download(MODEL + 'front.bin'),
    ]);
    // Handed over rather than left for the runtime to fetch, so that its arrival is counted too.
    ort.env.wasm.wasmBinary = engine;
    say('start', 0);
    const front = pianoFrontEnd(new Float32Array(tables.buffer, tables.byteOffset, tables.byteLength / 4));
    const network = await ort.InferenceSession.create(net, { executionProviders: [provider], graphOptimizationLevel: 'all' });
    const finisher = await ort.InferenceSession.create(head, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });

    const joiner = pianoJoiner();
    const plan = pianoSegments(samples.length);
    for (let index = 0; index < plan.length; index++) {
      say('notes', index / plan.length);
      const { from, to, into, begins } = plan[index];
      const segment = new Float32Array(SEGMENT_SAMPLES);
      if (to > from) segment.set(samples.subarray(from, to), into);
      const features = new ort.Tensor('float32', front.features([segment], index), [1, FRAMES, 229, 6]);
      const result = await network.run({ features });
      const scores = await result.scores.getData();
      // A graphics driver that gets the arithmetic wrong is told from one that works by this, and the page falls back.
      for (let i = 0; i < scores.length; i += 997) if (!Number.isFinite(scores[i])) throw new Error('the network gave numbers that are not numbers');
      const intervals = chooseIntervals(scores, joiner.start());
      const { count, first, last } = intervalRows(intervals, await result.ctx.getData());
      for (const tensor of [features, result.scores, result.ctx]) tensor.dispose?.();
      if (!count) { joiner.add({ notes: [], last: intervals.map(() => 0) }, begins); continue; }
      const answer = await finisher.run({ a: new ort.Tensor('float32', first, [count, WIDTH]), b: new ort.Tensor('float32', last, [count, WIDTH]) });
      joiner.add(segmentNotes(intervals, await answer.velocity.getData(), await answer.refined.getData()), begins);
    }
    self.postMessage({ type: 'done', events: joiner.finish() });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  }
};
