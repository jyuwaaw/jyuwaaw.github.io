// The piano model, from the page's side: whether this browser gets it, and
// one call that turns a window of a recording into notes and pedal. Imported
// only when a piano is transcribed.
import { PIANO_SAMPLE_RATE, pianoModelChecked, pianoModelFits, pianoRows } from '@/lib/transcribe-piano.mjs';

export { PIANO_SAMPLE_RATE };

// How the model will run here: 'webgpu', or null when the page should use its
// small detector instead. `?piano=` is for testing: `off` never runs it, `on`
// runs it in a browser it has not been checked in, and `wasm` runs the network
// on the processor, on one thread, which is many times slower and gives the
// notes of the Python package.
export async function pianoProvider() {
  const asked = new URLSearchParams(location.search).get('piano');
  if (asked === 'off') return null;
  if (asked === 'wasm') return 'wasm';
  // An iPad says it is a Mac; its touch screen gives it away.
  const mobile = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  let gpu = null;
  try { gpu = await navigator.gpu?.requestAdapter(); } catch { /* no graphics card to compute on */ }
  const checked = asked === 'on' || pianoModelChecked(navigator.userAgent, navigator.userAgentData);
  return pianoModelFits({ gpu, mobile, memory: navigator.deviceMemory, checked }) ? 'webgpu' : null;
}

// samples: mono Float32Array at PIANO_SAMPLE_RATE, `seconds` long.
// onProgress(stage, done): 'download', 'start' or 'notes', and how far along from 0 to 1.
// Resolves to { rows, pedal } as lib/transcribe-piano.mjs describes them. `signal` stops the model where
// it is: a whole piece can take a while on a slow graphics card, and the worker would go on computing.
export function pianoNotes(samples, seconds, provider, onProgress = () => {}, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./piano.worker.js', import.meta.url), { type: 'module' });
    const end = () => worker.terminate();
    signal?.addEventListener('abort', () => { end(); reject(new DOMException('stopped', 'AbortError')); }, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.stage, data.done);
      else if (data.type === 'done') { end(); resolve(pianoRows(data.events, seconds)); }
      else { end(); reject(new Error(data.message)); }
    };
    worker.onerror = event => { end(); reject(new Error(event.message || 'the piano model did not start')); };
    worker.postMessage({ samples, provider }, [samples.buffer]);
  });
}
