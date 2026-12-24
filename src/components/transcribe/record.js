// A take from the microphone, kept as plain samples: no codec in between, and
// at the rate the page's audio already runs at.
import { MAX_RECORD_SECONDS, joinBlocks } from '@/lib/transcribe-input.mjs';
import { audioContext, microphone } from './audio.js';

// The part that runs on the audio thread (public/transcribe/take.js).
const WORKLET = '/transcribe/take.js';
let worklet;

const DENIED = '没有拿到麦克风权限。在浏览器的地址栏或设置里允许这个页面用麦克风，再点一次。';
const REASONS = {
  NotAllowedError: DENIED,
  SecurityError: DENIED,
  NotFoundError: '没找到麦克风。接上一个，或者改成选文件。',
  NotReadableError: '麦克风打不开，可能被别的程序占着。',
};

// Opens the microphone and starts a take. `onProgress(seconds, peak)` is
// called about a dozen times a second; `onFull()` once the take is as long as
// one may be, and it is then for the caller to stop it. Resolves when sound is
// arriving, with `stop()`, which gives the take as an AudioBuffer, and `cancel()`.
// `signal` calls it off before that: the microphone is let go at once, however
// long the rest of the start would have taken.
export async function record({ onProgress, onFull, signal }) {
  const ctx = audioContext();
  if (!navigator.mediaDevices?.getUserMedia || !ctx.audioWorklet) throw new Error('这个浏览器不能直接录音，请改成选文件。');
  let stream;
  microphone(true);
  try {
    // What a browser does to a call by default is made for speech: it takes a
    // held note for noise and rides the volume. All of it is asked off.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (error) {
    microphone(false);
    throw new Error(REASONS[error.name] || '麦克风打不开，请改成选文件。');
  }
  const close = () => { stream.getTracks().forEach(track => track.stop()); microphone(false); };
  const calledOff = () => Object.assign(new Error('录音取消了。'), { name: 'AbortError' });
  if (signal?.aborted) { close(); throw calledOff(); }
  // A download that hangs or an audio clock that will not start must not keep the microphone open.
  signal?.addEventListener('abort', close, { once: true });
  let source, node, mute;
  try {
    worklet ||= ctx.audioWorklet.addModule(WORKLET);
    // A failed download must not stick: the next try loads the module again.
    try { await worklet; } catch (error) { worklet = null; throw error; }
    if (!signal?.aborted) await ctx.resume();
    if (signal?.aborted) throw calledOff();
    source = ctx.createMediaStreamSource(stream);
    // One channel, so a stereo microphone is mixed down rather than half kept.
    node = new AudioWorkletNode(ctx, 'take', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    // A node only runs while it leads to the speakers, so it does, through silence.
    mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(ctx.destination);
  } catch {
    close();
    // Called off by whoever asked for the take, whatever else went wrong meanwhile.
    if (signal?.aborted) throw calledOff();
    throw new Error('录音没能开始，请改成选文件。');
  }
  signal?.removeEventListener('abort', close);

  const limit = Math.round(MAX_RECORD_SECONDS * ctx.sampleRate);
  const blocks = [];
  let frames = 0;
  let full = false;
  let ended;
  const end = new Promise(resolve => { ended = resolve; });
  node.port.onmessage = ({ data }) => {
    if (!data) { ended(); return; }
    blocks.push(data);
    frames += data.length;
    let peak = 0;
    for (let i = 0; i < data.length; i += 4) peak = Math.max(peak, Math.abs(data[i]));
    onProgress?.(Math.min(frames, limit) / ctx.sampleRate, peak);
    if (frames >= limit && !full) { full = true; onFull?.(); }
  };
  function release() {
    node.port.onmessage = null;
    source.disconnect(); node.disconnect(); mute.disconnect();
    close();
  }
  return {
    async stop() {
      node.port.postMessage('stop');
      // The last partial block is on its way; a stalled audio thread must not hold the take back.
      await Promise.race([end, new Promise(resolve => setTimeout(resolve, 500))]);
      release();
      const samples = joinBlocks(blocks, limit);
      const buffer = ctx.createBuffer(1, Math.max(1, samples.length), ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      return buffer;
    },
    cancel() {
      node.port.postMessage('stop');
      release();
    },
  };
}
