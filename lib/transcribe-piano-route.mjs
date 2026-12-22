// Which way a piano goes on the transcribe page: to the piano model in this
// browser, or to the page's detector and the model that listens, which is sent
// the recording. Kept apart from the model's own code, which the page only
// loads when it runs the model: the page has to be able to decide this, and to
// take the other way, also when that code did not load.

// What a click on a piano does. `promised` is what the page was showing when
// the click came: that a piano stays in this browser. `failed` is that the
// model has already failed here, after which the page uses its detector and
// the model that listens. `provider` is what the browser answers at the click.
//
// One rule above the rest: a click made under that promise never sends the
// recording anywhere. The page asks whether the model can run more than once,
// and the answers can differ or arrive late (a graphics card can be there for
// one question and gone for the next), so the promise can be on screen when
// the model cannot run, or after it failed. Those are failures the visitor is
// told about, and the other way then takes a click made without the promise.
export function pianoRoute({ provider, promised, failed = false }) {
  if (failed) return promised ? 'failed' : 'detector';
  return provider ? 'model' : promised ? 'failed' : 'detector';
}

// Whether the page may say a piano stays in this browser: the model can run
// here and has not failed here.
export function pianoStaysHere({ provider, failed }) {
  return Boolean(provider) && !failed;
}
