export interface AudioEnhancementOptions {
  targetRms?: number;
  maxGain?: number;
  minGain?: number;
  noiseGate?: boolean;
}

export interface AudioEnhancementMetrics {
  inputRms: number;
  outputRms: number;
  appliedGain: number;
  noiseFloor: number;
}

/**
 * Experimental, streaming block-level enhancement for A/B comparison.
 * This is deliberately modest DSP, not a neural denoiser. The noise-gate
 * variant estimates a slowly changing low-level floor and attenuates blocks
 * near that floor before AGC. Raw PCM remains untouched for KWS.
 */
export class AdaptiveAudioEnhancer {
  private readonly targetRms: number;
  private readonly maxGain: number;
  private readonly minGain: number;
  private readonly noiseGate: boolean;
  private currentGain = 1;
  private noiseFloor = 0.002;

  constructor(options: AudioEnhancementOptions = {}) {
    this.targetRms = options.targetRms ?? 0.06;
    this.maxGain = options.maxGain ?? 6;
    this.minGain = options.minGain ?? 0.5;
    this.noiseGate = options.noiseGate ?? false;
  }

  process(input: Float32Array): { samples: Float32Array; metrics: AudioEnhancementMetrics } {
    if (input.length === 0) {
      return {
        samples: new Float32Array(0),
        metrics: { inputRms: 0, outputRms: 0, appliedGain: this.currentGain, noiseFloor: this.noiseFloor },
      };
    }

    let sumSquares = 0;
    for (let i = 0; i < input.length; i += 1) sumSquares += input[i] * input[i];
    const inputRms = Math.sqrt(sumSquares / input.length);

    if (this.noiseGate) {
      // Update the floor conservatively from blocks close to the current floor.
      if (inputRms < this.noiseFloor * 3 || inputRms < 0.001) {
        this.noiseFloor = this.noiseFloor * 0.96 + inputRms * 0.04;
      }
    }

    const gateThreshold = Math.max(0.001, this.noiseFloor * 2.2);
    const gateGain = this.noiseGate && inputRms < gateThreshold
      ? Math.max(0.08, inputRms / Math.max(gateThreshold, 0.0001))
      : 1;

    const belowNoiseGate = this.noiseGate && inputRms < gateThreshold;
    const desiredGain = belowNoiseGate
      ? 1
      : inputRms > 0.0005
        ? Math.min(this.maxGain, Math.max(this.minGain, this.targetRms / inputRms))
        : 1;
    // Smooth gain changes to avoid pumping and audible discontinuities.
    const smoothing = desiredGain < this.currentGain ? 0.35 : 0.12;
    this.currentGain += (desiredGain - this.currentGain) * smoothing;
    const appliedGain = this.currentGain * gateGain;

    const output = new Float32Array(input.length);
    let outputSquares = 0;
    for (let i = 0; i < input.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, input[i] * appliedGain));
      output[i] = sample;
      outputSquares += sample * sample;
    }

    return {
      samples: output,
      metrics: {
        inputRms,
        outputRms: Math.sqrt(outputSquares / output.length),
        appliedGain,
        noiseFloor: this.noiseFloor,
      },
    };
  }

  reset(): void {
    this.currentGain = 1;
    this.noiseFloor = 0.002;
  }
}
