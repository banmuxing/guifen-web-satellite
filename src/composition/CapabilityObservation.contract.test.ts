/**
 * Compile-time fixtures for speech capability observation contracts.
 * The composition layer may reference concrete capabilities without reversing
 * dependencies from core or interaction toward implementations.
 */
import type { ObservableCapability } from "../core/CapabilityState.ts";
import type { SpeechInteraction, SpeechInteractionState } from "../interaction/SpeechInteraction.ts";
import type { ContinuousListeningService, ContinuousListeningState } from "../services/vad/ContinuousListeningService.ts";
import type { WakeWordService, WakeWordState } from "../terminal/browser/providers/WakeWordService.ts";

type Assert<T extends true> = T;

export type SpeechInteractionObservableContract = Assert<
  SpeechInteraction extends ObservableCapability<SpeechInteractionState> ? true : false
>;
export type ContinuousListeningObservableContract = Assert<
  ContinuousListeningService extends ObservableCapability<ContinuousListeningState> ? true : false
>;
export type WakeWordObservableContract = Assert<
  WakeWordService extends ObservableCapability<WakeWordState> ? true : false
>;
