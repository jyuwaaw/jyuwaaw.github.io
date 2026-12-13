// The in-browser note detector. Imported only when someone starts a
// transcription: TensorFlow.js is over a megabyte.
import { BasicPitch } from '@spotify/basic-pitch';
import { DETECT_SAMPLE_RATE, detectNotes } from '@/lib/transcribe-detect.mjs';

export { DETECT_SAMPLE_RATE };

let model;
export async function detect(samples, onProgress) {
  model ||= new BasicPitch('/models/basic-pitch/model.json');
  try {
    return await detectNotes(model, samples, onProgress);
  } catch (error) {
    // A failed download must not stick: the next try loads the model again.
    model = null;
    throw error;
  }
}
