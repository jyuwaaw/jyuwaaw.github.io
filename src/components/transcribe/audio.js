// Everything the page does with sound: decode a file, cut and resample the
// window to transcribe, encode it for upload, and play it back next to the notes.
import { slurred } from '@/lib/transcribe.mjs';
import { fileRefusal, kindOf } from '@/lib/transcribe-input.mjs';
import { findSoundTrack } from '@/lib/transcribe-sound-track.mjs';
import { hertzOf, pluckedString } from '@/lib/transcribe-pluck.mjs';

// Notes this close to where playback starts are played from their beginning.
const TOGETHER = 0.03;
let context;
export function audioContext() {
  context ||= new (window.AudioContext || window.webkitAudioContext)();
  return context;
}

// On an iPhone or iPad the page's own sound counts as an effect, like a key click: the ring/silent switch
// mutes it, in every browser there, since they all run Safari's engine. A recording in an <audio> element
// is not muted, which is why a song with its recording could be heard and its notes alone could not.
// Telling the browser that the page plays music lifts that (navigator.audioSession, Safari 16.4 and later;
// other browsers have nothing to be told). While the microphone is open the browser chooses for itself,
// as it always did, so that a take is not cut off.
let listening = false;
const session = type => { try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch { /* the browser decides */ } };
export function musicPlays() { if (!listening) session('playback'); }
export function microphone(open) { listening = open; if (open) session('auto'); }

const UNREADABLE = '这个文件读不出声音，换成 MP3、M4A 或 WAV 试试。';
// A screen recording made with the sound off looks like any other video.
const NO_SOUND = '这个视频里没读到声音。可能录的时候没录上声音，或者是浏览器不认识的格式：换成 MP4，或者只导出声音再试。';

export async function decode(arrayBuffer, unreadable = UNREADABLE) {
  let buffer;
  try { buffer = await audioContext().decodeAudioData(arrayBuffer); }
  catch { throw new Error(unreadable); }
  if (buffer.duration < 1) throw new Error('录音太短了，至少要 1 秒。');
  return buffer;
}

// How long a file plays, read from its header by a media element without
// decoding it. Null when the browser cannot tell, or takes too long to.
function playingTime(file) {
  return new Promise(resolve => {
    const element = document.createElement('video');
    const url = URL.createObjectURL(file);
    function done(seconds) {
      clearTimeout(timer);
      element.onloadedmetadata = element.onerror = null;
      element.removeAttribute('src');
      element.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(seconds) ? seconds : null);
    }
    const timer = setTimeout(() => done(null), 1500);
    element.preload = 'metadata';
    element.muted = true;
    element.onloadedmetadata = () => done(element.duration);
    element.onerror = () => done(null);
    element.src = url;
  });
}

// A video's sound track, read out of the file on its own and decoded. Null
// when that cannot be done, or when what comes out is not as long as the
// file's index said, which would mean the track was put together wrong.
async function decodeSoundTrack(file) {
  const track = await findSoundTrack({ size: file.size, read: (start, end) => file.slice(start, end).arrayBuffer() });
  if (!track) return null;
  const tooLong = fileRefusal({ size: 0, seconds: track.seconds });
  if (tooLong) throw new Error(tooLong);
  try {
    const buffer = await audioContext().decodeAudioData((await track.read()).buffer);
    return Math.abs(buffer.duration - track.seconds) < 1 + track.seconds / 50 ? buffer : null;
  } catch { return null; }
}

// The sound of a recording, or of a video or screen recording. Of a video only
// the sound is decoded; the picture is never looked at.
export async function decodeFile(file) {
  const kind = kindOf(file);
  const tooLong = fileRefusal({ size: 0, seconds: await playingTime(file) });
  if (tooLong) throw new Error(tooLong);
  if (kind === 'video') {
    const buffer = await decodeSoundTrack(file);
    if (buffer) {
      if (buffer.duration < 1) throw new Error('录音太短了，至少要 1 秒。');
      return buffer;
    }
  }
  // Anything else goes to the browser whole, so it has to fit in memory.
  const tooBig = fileRefusal({ size: file.size, kind });
  if (tooBig) throw new Error(tooBig);
  let bytes;
  try { bytes = await file.arrayBuffer(); }
  catch { throw new Error('文件没能读进来，请再试一次。'); }
  const buffer = await decode(bytes, kind === 'video' ? NO_SOUND : UNREADABLE);
  // Where the browser could not tell beforehand how long the file plays, it is known now.
  const stillTooLong = fileRefusal({ size: 0, seconds: buffer.duration });
  if (stillTooLong) throw new Error(stillTooLong);
  return buffer;
}

// One window of the recording, mixed to mono at the given rate.
export async function monoWindow(buffer, start, seconds, rate) {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.round(seconds * rate)), rate);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0, start, seconds);
  return (await offline.startRendering()).getChannelData(0);
}

// Mono samples -> a 16-bit WAV file.
export function wavBlob(samples, rate) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

// Mono samples -> the 16-bit WAV data URL the Worker expects for a short recording.
export function wavDataUrl(samples, rate) {
  const blob = wavBlob(samples, rate);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('录音没能打包，请重试。'));
    reader.readAsDataURL(blob);
  });
}

// Loudest sample in each of `count` equal slices, for the overview strip.
export function peaks(buffer, count) {
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / count));
  // Looking at every 16th sample is plenty for a strip this small.
  const stride = Math.max(1, Math.floor(step / 256));
  const out = [];
  for (let i = 0; i < count; i++) {
    let peak = 0;
    for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += stride) peak = Math.max(peak, Math.abs(data[j]));
    out.push(peak);
  }
  const top = Math.max(...out, 0.01);
  return out.map(p => p / top);
}

// A guitar's notes are played on plucked strings: one buffer a pitch, made the first time it is needed.
const strings = new Map();
function stringFor(ctx, pitch) {
  if (!strings.has(pitch)) {
    const { samples, tune } = pluckedString(pitch, ctx.sampleRate);
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    strings.set(pitch, { buffer, tune });
  }
  return strings.get(pitch);
}

// `since` is how long the note had been sounding where playback starts.
function pluck(ctx, bus, { buffer, tune }, note, at, end, since) {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = tune;
  const gain = ctx.createGain();
  // A hammer-on, pull-off or slide is not plucked again: it comes in softer, without the snap.
  // So does a note already ringing where playback starts, from as far into its decay as it was.
  const joined = since > TOGETHER;
  const soft = joined || slurred(note.how);
  const level = soft && !joined ? 0.16 : 0.24;
  if (soft) { gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(level, at + 0.012); }
  else gain.gain.setValueAtTime(level, at);
  // Damped when the note ends, not cut.
  gain.gain.setTargetAtTime(0, end, 0.03);
  source.connect(gain).connect(bus);
  source.start(at, joined ? since * tune : 0);
  source.stop(end + 0.25);
  return source;
}

function tone(ctx, bus, note, at, end) {
  const source = ctx.createOscillator();
  source.type = 'triangle';
  source.frequency.value = hertzOf(note.pitch);
  const gain = ctx.createGain();
  // A fast attack and a long decay: closer to a string than a held beep.
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.22, at + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.05, end);
  gain.gain.exponentialRampToValueAtTime(0.0001, end + 0.12);
  source.connect(gain).connect(bus);
  source.start(at);
  source.stop(end + 0.14);
  return source;
}

// A recorded instrument from voices.js plays the note itself; it only needs
// to be told when. One struck again where playback starts comes in softer.
function sampled(voice, note, at, end, since) {
  voice.start(note.pitch, at, end - at, since > TOGETHER || slurred(note.how));
}

// Plays the recording's window, the notes, or both, on one clock, so what you
// hear lines up with the playhead. `voice` is what the notes are played on:
// 'string' for the page's plucked string, 'tone' for its plain tones, or a
// recorded instrument loaded by voices.js. Returns the playhead reader and a
// stop function.
export function play({ buffer, start, seconds, notes, mix, voice = 'tone', from = 0, onEnd }) {
  musicPlays();
  const ctx = audioContext();
  ctx.resume();
  const sounding = mix === 'original' ? [] : notes.filter(note => note.offset > from && note.onset < seconds);
  const recorded = typeof voice === 'object' ? voice : null;
  // Made before the clock is read: a string takes a few milliseconds to build.
  const plucked = voice === 'string' ? new Map(sounding.map(note => [note.pitch, stringFor(ctx, note.pitch)])) : null;
  const t0 = ctx.currentTime + 0.08;
  const sources = [];
  const out = ctx.createGain();
  out.connect(ctx.destination);
  if (buffer && mix !== 'notes') {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = mix === 'both' ? 0.7 : 1;
    source.connect(gain).connect(out);
    source.start(t0, start + from, Math.max(0, seconds - from));
    sources.push(source);
  }
  if (sounding.length) {
    // Chords add up; the compressor keeps a dense passage from clipping.
    const bus = ctx.createDynamicsCompressor();
    bus.connect(out);
    if (recorded) {
      const level = ctx.createGain();
      level.gain.value = recorded.gain;
      recorded.output.connect(level).connect(bus);
      sources.push({ stop() { recorded.stop(); recorded.output.disconnect(level); } });
    }
    for (const note of sounding) {
      const at = t0 + Math.max(0, note.onset - from);
      const end = Math.max(at + 0.03, t0 + Math.min(seconds, note.offset) - from);
      if (recorded) sampled(recorded, note, at, end, from - note.onset);
      else sources.push(plucked ? pluck(ctx, bus, plucked.get(note.pitch), note, at, end, from - note.onset) : tone(ctx, bus, note, at, end));
    }
  }
  let stopped = false;
  const timer = setTimeout(() => { if (!stopped) { stop(); onEnd?.(); } }, (seconds - from + 0.25) * 1000);
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const source of sources) { try { source.stop(); } catch { /* not started yet */ } }
    out.disconnect();
  }
  return { stop, time: () => Math.max(0, Math.min(seconds, ctx.currentTime - t0 + from)) };
}
