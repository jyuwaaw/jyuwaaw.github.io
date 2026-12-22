// Runs on the audio thread while the transcribe page records from the
// microphone: hands the samples to the page a block at a time, untouched.
// Any message from the page ends the take: what is left goes out, then null.
const BLOCK = 4096;

class Take extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK);
    this.filled = 0;
    this.over = false;
    this.port.onmessage = () => {
      this.over = true;
      this.port.postMessage(this.block.slice(0, this.filled));
      this.port.postMessage(null);
    };
  }

  process(inputs) {
    if (this.over) return false;
    const samples = inputs[0][0];
    if (!samples) return true;
    for (let i = 0; i < samples.length; i++) {
      this.block[this.filled++] = samples[i];
      if (this.filled === BLOCK) {
        this.port.postMessage(this.block, [this.block.buffer]);
        this.block = new Float32Array(BLOCK);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('take', Take);
