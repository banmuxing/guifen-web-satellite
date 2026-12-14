import type { UserTurnTimerScheduler } from "../../interaction/SpeechTurnContracts.ts";

/** Browser timer adapter using a monotonic clock for duration-based policies. */
export function createBrowserTimerScheduler(): UserTurnTimerScheduler {
  return {
    now: () => performance.now(),
    schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
    cancel: (handle) => window.clearTimeout(handle as number),
  };
}
