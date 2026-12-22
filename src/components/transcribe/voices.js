// Recorded instruments to hear a transcription on, next to the two voices the
// page synthesizes itself. Nothing here loads until a visitor picks one: then
// the player (smplr) and only the samples the notes need, from this site's own
// copy under /voices/ (public/voices/, where its README says what they are and
// how they are licensed). lib/transcribe-voices.mjs lists the voices and files.
import {
  BUILT_IN, PIANO_FOLDER, PIANO_FORMATS, SOUNDFONT_FOLDER, VELOCITY, VOICES, VOICES_PATH, pianoFile, soundfontFile,
} from '@/lib/transcribe-voices.mjs';
import { audioContext } from './audio.js';

export { BUILT_IN, VOICES };

// A hammer-on, or a note already ringing where playback starts, comes in softer.
// The piano keeps its layer, so a soft note there is turned down instead.
const SOFT_VELOCITY = 50;
const SOFT_DB = -8;
// How far ahead notes are handed to the audio clock. The library's 0.2 s is
// too little for a tab in the background, where timers fire once a second.
const AHEAD_MS = 4000;

// The instrument in memory: one at a time, because a decoded piano is large
// (each of its samples is 8–13 s of stereo). `loading` is the one on its way.
let held = null;
let loading = null;
const covers = (entry, id, pitches) => entry?.id === id && pitches.every(pitch => entry.pitches.has(pitch));

// The voice, when it is already in memory with every pitch in `pitches`.
export const readyVoice = (id, pitches) => covers(held, id, pitches) ? held.voice : null;

// Resolves to a voice that can play every pitch in `pitches`. `onProgress`
// hears how many samples have arrived, of how many. Asking for another voice
// while one loads abandons the first, whose promise then rejects.
export function loadVoice(id, pitches, onProgress) {
  const spec = VOICES.find(voice => voice.id === id && voice.id !== BUILT_IN);
  if (!spec) return Promise.reject(new Error('没有这个音色。'));
  if (readyVoice(id, pitches)) return Promise.resolve(held.voice);
  if (covers(loading, id, pitches)) return loading.promise;
  const mine = { id, pitches: new Set([...(held?.id === id ? held.pitches : []), ...pitches]) };
  mine.promise = build(spec, mine, onProgress).finally(() => { if (loading === mine) loading = null; });
  loading = mine;
  return mine.promise;
}

// Which encoding of a soundfont voice to ask for. The player chooses between
// the piano's two itself; for a soundfont it is given one file, so this follows
// its rule: Ogg where the browser plays it, except Safari, which says it does
// and then fails to decode some.
function soundfontFormat() {
  const agent = navigator.userAgent;
  if (agent.includes('Safari') && !agent.includes('Chrome') && !agent.includes('Chromium')) return 'mp3';
  return document.createElement('audio').canPlayType('audio/ogg') ? 'ogg' : 'mp3';
}

// The player asks for a piano sample by its published name, "Mp%20D%230.ogg";
// this is the name the copy has it under.
const ownPianoName = url => url.replace(/[^/]+(?=\.\w+$)/, name => pianoFile(decodeURIComponent(name)));

// Where the player reads a file from: the browser's cache when an earlier
// visit fetched it, else this site. A file that does not arrive fails the
// whole voice, which the page then says: the player's own storage would play
// on without that note, and keep the error page in the cache as the sample.
function shelf(own = url => url) {
  // No cache in some private windows: then every file is a plain request.
  const cache = 'caches' in window ? caches.open('by-ear-voices').catch(() => null) : null;
  return {
    async fetch(asked) {
      const url = own(asked);
      const kept = await (await cache)?.match(url).catch(() => null);
      if (kept) return kept;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status} for ${url}`);
      (await cache)?.put(url, response.clone()).catch(() => {});
      return response;
    },
  };
}

async function build(spec, mine, onProgress) {
  const { SplendidGrandPiano, Soundfont, Scheduler } = await import('smplr');
  const context = audioContext();
  const output = context.createGain();
  const options = {
    destination: output,
    scheduler: Scheduler(context, { lookaheadMs: AHEAD_MS, intervalMs: 200 }),
    notesToLoad: { notes: [...mine.pitches], velocityRange: [VELOCITY, VELOCITY], fallback: 'nearest' },
    onLoadProgress: progress => { if (loading === mine) onProgress?.(progress.loaded, progress.total); },
  };
  const instrument = spec.piano
    ? SplendidGrandPiano(context, { ...options, storage: shelf(ownPianoName), baseUrl: `${VOICES_PATH}/${PIANO_FOLDER}`, formats: PIANO_FORMATS })
    : Soundfont(context, { ...options, storage: shelf(), instrumentUrl: `${VOICES_PATH}/${SOUNDFONT_FOLDER}/${soundfontFile(spec.name, soundfontFormat())}` });
  const dispose = () => { try { instrument.dispose(); } catch { /* already gone */ } output.disconnect(); };
  try { await instrument.ready; }
  catch (error) { dispose(); throw error; }
  if (loading !== mine) { dispose(); throw new Error('换了别的音色。'); }
  const voice = {
    id: spec.id, output, gain: spec.gain,
    // `at` is on the audio clock, `seconds` how long the note is held.
    start(pitch, at, seconds, soft) {
      const note = instrument.start({ note: pitch, time: at, duration: seconds, velocity: soft && !spec.piano ? SOFT_VELOCITY : VELOCITY });
      if (soft && spec.piano) note.fadeTo(SOFT_DB, 0.01, at);
    },
    stop() { instrument.stop(); },
  };
  held?.dispose();
  held = { ...mine, voice, dispose };
  return voice;
}
