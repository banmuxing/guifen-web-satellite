/**
 * Platform- and engine-neutral contracts for local audio detection.
 * These interfaces describe behavior only; Sherpaw/Sherpa are replaceable providers.
 */
import type { ObservableCapability } from "./CapabilityState.ts";

export type WakeWordProviderState = "disabled" | "loading" | "ready" | "error";

export interface WakeWordProviderCallbacks {
  onStateChange?(state: WakeWordProviderState): void;
  onWake?(): void;
  onError?(error: unknown): void;
}

export type WakeWordProviderFactory = (callbacks: WakeWordProviderCallbacks) => WakeWordProvider;

export interface WakeWordProvider {
  readonly currentState: WakeWordProviderState;
  /** Absolute 16 kHz sample position at the end of the most recent wake phrase. */
  readonly lastDetectionEndSample: number;
  start(): Promise<void>;
  flush(): Promise<void>;
  stop(): void;
  feedAudio(samples: Float32Array, sampleRate: number): void;
  dispose(): Promise<void>;
}

export interface ObservableWakeWordProvider extends WakeWordProvider, ObservableCapability<WakeWordProviderState> {}

export interface SpeechPresenceDetectionResult {
  speechDetected: boolean;
  processedFrames: number;
  inferenceDurationMs: number;
}

/** Receives mono Float32 PCM at 16 kHz. It does not own a microphone or upload audio. */
export interface SpeechPresenceDetector {
  load(): Promise<void>;
  processAudio(samples: Float32Array): SpeechPresenceDetectionResult;
  reset(): void;
  dispose(): void;
}

/** Stateful gate used by continuous listening to confirm local speech activity. */
export interface SpeechPresenceGate {
  readonly isSpeechActive: boolean;
  load(): Promise<void>;
  processFrame(samples: Float32Array, sampleRate: number, speechStarted: boolean): boolean;
  consumeSegment(): boolean;
  reset(): void;
  dispose(): void;
}
