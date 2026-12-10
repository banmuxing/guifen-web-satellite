/**
 * AudioWorklet processor for local VAD sampling.
 * It batches microphone PCM into fixed-size mono frames and sends them to
 * the main thread. The output is always silent.
 */
class GuifenVadProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();

    const requestedSize = options.processorOptions?.frameSize ?? 2048;
    this.frameSize = Math.max(128, requestedSize);
    this.frame = new Float32Array(this.frameSize);
    this.offset = 0;
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (output) {
      for (const channel of output) channel.fill(0);
    }

    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const channels = input.length;
    const samples = input[0];
    if (!samples) return true;

    for (let i = 0; i < samples.length; i += 1) {
      let monoSample = 0;
      for (let channel = 0; channel < channels; channel += 1) {
        monoSample += input[channel]?.[i] ?? 0;
      }
      this.frame[this.offset] = monoSample / channels;
      this.offset += 1;

      if (this.offset >= this.frameSize) {
        const completedFrame = this.frame;
        this.frame = new Float32Array(this.frameSize);
        this.offset = 0;
        this.port.postMessage(
          { type: "audio-frame", samples: completedFrame },
          [completedFrame.buffer],
        );
      }
    }

    return true;
  }
}

registerProcessor("guifen-vad-processor", GuifenVadProcessor);
