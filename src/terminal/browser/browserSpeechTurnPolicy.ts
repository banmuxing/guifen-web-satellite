import type { BrowserSpeechTurnPolicy } from "./BrowserSatelliteAudioController.ts";
import { createBrowserTimerScheduler } from "./createBrowserTimerScheduler.ts";

/**
 * Initial production candidate, based on the current 2.2s confirmed-speech VAD
 * endpoint. Real-device measurements may tune these values before stabilization.
 */
export const browserSpeechTurnPolicy: BrowserSpeechTurnPolicy = {
  settlingMs: 500,
  recognitionTimeoutMs: 30_000,
  maxPendingSegments: 8,
  scheduler: createBrowserTimerScheduler(),
};
