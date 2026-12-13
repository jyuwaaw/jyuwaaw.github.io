// Note detection with Basic Pitch (Spotify, Apache-2.0), shared by the page and
// the evaluation script so both score the same thing. The caller supplies the
// model: the page loads it lazily, the script loads it from disk.
import { addPitchBendsToNoteEvents, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';

export const DETECT_SAMPLE_RATE = 22050;
// The Python reference defaults: onset 0.5, frame 0.3, 11 frames (127.7 ms).
const ONSET_THRESHOLD = 0.5;
const FRAME_THRESHOLD = 0.3;
const MIN_NOTE_FRAMES = 11;

// samples: mono Float32Array at 22.05 kHz.
// Returns [onset s, offset s, MIDI pitch, strength 0–1] rows, earliest first.
export async function detectNotes(basicPitch, samples, onProgress = () => {}) {
  const frames = [], onsets = [], contours = [];
  await basicPitch.evaluateModel(samples, (f, o, c) => {
    frames.push(...f); onsets.push(...o); contours.push(...c);
  }, onProgress);
  const events = noteFramesToTime(addPitchBendsToNoteEvents(contours,
    outputToNotesPoly(frames, onsets, ONSET_THRESHOLD, FRAME_THRESHOLD, MIN_NOTE_FRAMES)));
  return events
    .map(e => [round(e.startTimeSeconds), round(e.startTimeSeconds + e.durationSeconds), e.pitchMidi, Math.round(e.amplitude * 1000) / 1000])
    .sort((a, b) => a[0] - b[0] || a[2] - b[2]);
}

const round = seconds => Math.round(seconds * 1000) / 1000;
