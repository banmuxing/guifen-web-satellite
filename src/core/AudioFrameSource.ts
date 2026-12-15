/**
 * Platform-neutral stream of mono Float32 PCM frames.
 * Implementations own their capture resources; consumers only receive frames.
 */
export interface AudioFrame {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  /** Monotonic timestamp in milliseconds, shared with the consumer's clock. */
  readonly timestampMs: number;
}

export interface AudioFrameSourceCallbacks {
  onFrame(frame: AudioFrame): void;
  onError(error: unknown): void;
}

export interface AudioFrameSource {
  readonly isRunning: boolean;
  readonly sampleRate: number | null;
  start(callbacks: AudioFrameSourceCallbacks): Promise<void>;
  stop(): Promise<void>;
}
