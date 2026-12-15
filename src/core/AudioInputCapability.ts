import type { AudioFrameSource } from "./AudioFrameSource.ts";
import type { ObservableCapability } from "./CapabilityState.ts";

/** Platform-neutral microphone processing preferences. */
export interface AudioInputProcessingOptions {
  readonly echoCancellation: boolean;
  readonly noiseSuppression: boolean;
  readonly autoGainControl: boolean;
  readonly sampleRate?: number;
}

/** Safe, platform-neutral subset of the active input configuration. */
export interface AudioInputDiagnostics {
  readonly state: "live" | "ended" | "unavailable";
  readonly echoCancellation?: boolean;
  readonly noiseSuppression?: boolean;
  readonly autoGainControl?: boolean;
  readonly sampleRate?: number;
  readonly channelCount?: number;
}

/**
 * A single acquired input lease. The lease owns its frame source, not the
 * physical device; releasing it must stop frame delivery before releasing
 * the underlying shared device lease.
 */
export interface AudioInputLease {
  readonly frames: AudioFrameSource;
  release(): Promise<void>;
}

export type AudioInputState = "idle" | "requesting" | "live" | "device-lost" | "permission-denied" | "unavailable" | "disposed";

export interface AudioInputStateChange {
  readonly state: AudioInputState;
  /** Stable, platform-neutral reason; never contains device identifiers. */
  readonly reason?: "permission-denied" | "device-disconnected" | "track-ended" | "unsupported" | "device-change" | "device-not-found" | "device-busy" | "unknown";
  readonly recoverable: boolean;
  readonly message?: string;
}

/**
 * Terminal-owned audio input capability. It exposes lifecycle and processed
 * PCM, never browser objects such as MediaStream, MediaStreamTrack or AudioContext.
 */
export interface AudioInputCapability {
  acquire(): Promise<AudioInputLease>;
  getState(): AudioInputStateChange;
  subscribe(listener: (change: AudioInputStateChange) => void): () => void;
  getDiagnostics(): AudioInputDiagnostics | null;
  configureProcessing(options: AudioInputProcessingOptions): void;
  dispose(): Promise<void>;
}

/** Audio input capability with the shared snapshot and event observation surface. */
export interface ObservableAudioInputCapability extends AudioInputCapability, ObservableCapability<AudioInputState> {}
