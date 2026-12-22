// The piano model on the transcribe page is run by ONNX Runtime Web, which the
// page loads at run time from /vendor/ort/ rather than through the bundler:
// its WebAssembly file is 29 MB and has to sit next to the script that loads it.
// This copies the three files of its WebGPU build out of node_modules. They are
// not committed; `npm run build` and `npm run dev` run this first.
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const from = new URL('../node_modules/onnxruntime-web/dist/', import.meta.url);
const to = new URL('../public/vendor/ort/', import.meta.url);
const FILES = ['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];

await mkdir(to, { recursive: true });
let bytes = 0;
for (const name of FILES) {
  await copyFile(new URL(name, from), new URL(name, to));
  bytes += (await stat(new URL(name, to))).size;
}
console.log(`piano: ${FILES.length} runtime files, ${(bytes / 1e6).toFixed(1)} MB, in ${fileURLToPath(to)}`);
