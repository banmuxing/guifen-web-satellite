import type { SpeechPresenceGate } from "../../../core/AudioDetectionProviders.ts";
import { LocalSpeechPresenceGate } from "../../../services/vad/LocalSpeechPresenceGate.ts";
import {
  SherpaSpeechPresenceDetector,
  type SherpaSpeechPresenceOptions,
} from "../../../services/vad/SherpaSpeechPresenceDetector.ts";

/** Browser's default local speech-presence provider; replace this factory to use another engine. */
export function createBrowserSpeechPresenceGate(
  options: Pick<SherpaSpeechPresenceOptions, "threshold" | "minSilenceDuration" | "minSpeechDuration"> = {},
): SpeechPresenceGate {
  return new LocalSpeechPresenceGate(new SherpaSpeechPresenceDetector({
    threshold: options.threshold ?? 0.5,
    minSpeechDuration: options.minSpeechDuration ?? 0.15,
    minSilenceDuration: options.minSilenceDuration ?? 0.3,
  }));
}
