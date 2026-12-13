/**
 * Compile-time fixtures for speech capability observation contracts.
 * Kept outside src/core so core remains independent from concrete capabilities.
 */
import type { ObservableCapability } from "../core/CapabilityState.ts";
import type { SpeechInteraction, SpeechInteractionState } from "./SpeechInteraction.ts";
import type { ContinuousListeningService, ContinuousListeningState } from "../services/vad/ContinuousListeningService.ts";
import type { WakeWordService, WakeWordState } from "../terminal/browser/providers/WakeWordService.ts";

declare const speechInteraction: SpeechInteraction;
declare const continuousListening: ContinuousListeningService;
declare const wakeWordService: WakeWordService;

export const observableSpeechInteractionFixture: ObservableCapability<SpeechInteractionState> = speechInteraction;
export const observableContinuousListeningFixture: ObservableCapability<ContinuousListeningState> = continuousListening;
export const observableWakeWordFixture: ObservableCapability<WakeWordState> = wakeWordService;
