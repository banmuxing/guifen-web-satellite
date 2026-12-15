/** Stateful linear resampler. Keeps boundary samples so adjacent audio frames remain continuous. */
export class StreamingPcmResampler {
  private buffer = new Float32Array(0);
  private position = 0;
  private inputRate: number | null = null;

  process(samples: Float32Array, inputRate: number, outputRate = 16000): Float32Array {
    if (samples.length === 0) return new Float32Array(0);
    if (!Number.isFinite(inputRate) || inputRate < outputRate) {
      throw new RangeError("输入采样率必须不低于目标采样率");
    }
    if (this.inputRate !== null && this.inputRate !== inputRate) {
      this.reset();
    }
    this.inputRate = inputRate;

    const joined = new Float32Array(this.buffer.length + samples.length);
    joined.set(this.buffer);
    joined.set(samples, this.buffer.length);

    if (inputRate === outputRate) {
      this.buffer = new Float32Array(0);
      this.position = 0;
      return new Float32Array(samples);
    }

    const step = inputRate / outputRate;
    const output: number[] = [];
    while (this.position + 1 < joined.length) {
      const index = Math.floor(this.position);
      const fraction = this.position - index;
      output.push(joined[index] * (1 - fraction) + joined[index + 1] * fraction);
      this.position += step;
    }

    const consumed = Math.min(Math.floor(this.position), joined.length - 1);
    this.buffer = joined.slice(consumed);
    this.position -= consumed;
    return Float32Array.from(output);
  }

  reset(): void {
    this.buffer = new Float32Array(0);
    this.position = 0;
    this.inputRate = null;
  }
}
