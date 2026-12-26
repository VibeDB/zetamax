class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const settings = options.processorOptions || {};
    this.targetRate = settings.targetRate || 16000;
    this.frameSamples = settings.frameSamples || 512;
    this.step = sampleRate / this.targetRate;
    this.position = 0;
    this.pending = new Float32Array(this.frameSamples);
    this.pendingCount = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0] && outputs[0][0];
    if (output) {
      if (input) output.set(input);
      else output.fill(0);
    }
    if (!input || input.length === 0) return true;
    let position = this.position;
    while (position < input.length) {
      const index = Math.floor(position);
      const fraction = position - index;
      const left = input[index] ?? 0;
      const right = input[Math.min(index + 1, input.length - 1)] ?? left;
      this.pending[this.pendingCount] = left + (right - left) * fraction;
      this.pendingCount += 1;
      if (this.pendingCount === this.frameSamples) {
        const frame = this.pending;
        this.pending = new Float32Array(this.frameSamples);
        this.pendingCount = 0;
        this.port.postMessage(frame, [frame.buffer]);
      }
      position += this.step;
    }
    this.position = position - input.length;
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
