/**
 * Compile-time compatibility fixtures for the shared capability contracts.
 * This file is included by tsconfig.app.json and is intentionally not imported
 * by the application runtime.
 */
import type {
  CapabilityEvent,
  CapabilitySnapshot,
  ObservableCapability,
} from "./CapabilityState.ts";
import type { AudioInputState, AudioInputStateChange } from "./AudioInputCapability.ts";

interface SpeechOutputState {
  readonly enabled: boolean;
  readonly speaking: boolean;
  readonly playbackActive: boolean;
}

// Capability-specific states remain independent: microphone uses its existing
// state union while TTS keeps multiple orthogonal booleans.
export const microphoneSnapshotFixture: CapabilitySnapshot<AudioInputState> = {
  state: "device-lost",
  fault: {
    code: "microphone.track-ended",
    message: "麦克风输入已中断",
    recoverable: true,
  },
};

export const speechOutputSnapshotFixture: CapabilitySnapshot<SpeechOutputState> = {
  state: {
    enabled: true,
    speaking: true,
    playbackActive: false,
  },
  fault: null,
};

export const stateChangedFixture: CapabilityEvent<AudioInputState> = {
  type: "state-changed",
  previousState: "live",
  currentState: "device-lost",
};

export const faultRaisedFixture: CapabilityEvent<AudioInputState> = {
  type: "fault-raised",
  currentState: "device-lost",
  fault: {
    code: "microphone.track-ended",
    message: "麦克风输入已中断",
    recoverable: true,
  },
};

export const faultClearedFixture: CapabilityEvent<AudioInputState> = {
  type: "fault-cleared",
  currentState: "idle",
};

// The existing microphone-specific state-change shape remains valid and is
// deliberately not replaced by the generic observation contract.
export const legacyMicrophoneChangeFixture: AudioInputStateChange = {
  state: "live",
  recoverable: true,
};

export const observableMicrophoneFixture: ObservableCapability<AudioInputState> = {
  getSnapshot: () => microphoneSnapshotFixture,
  subscribeEvents: (_listener) => () => undefined,
};
