/** Turns microphone sound into 100 ms pieces of 16 kHz, 16-bit audio, the format the speech service expects. */
class Pieces extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.sum = 0;
    this.count = 0;
    this.position = 0;
    this.piece = new Int16Array(1600);
    this.filled = 0;
  }

  process([input]) {
    for (const sample of input[0] ?? []) {
      // Averaging the samples behind each output value also keeps high tones from turning into noise.
      this.sum += sample;
      this.count++;
      if (++this.position < this.step) continue;
      this.position -= this.step;
      const value = Math.max(-1, Math.min(1, this.sum / this.count));
      this.piece[this.filled++] = value * 32767;
      this.sum = this.count = 0;
      if (this.filled < this.piece.length) continue;
      this.port.postMessage(this.piece.buffer, [this.piece.buffer]);
      this.piece = new Int16Array(1600);
      this.filled = 0;
    }
    return true;
  }
}
registerProcessor('pieces', Pieces);
