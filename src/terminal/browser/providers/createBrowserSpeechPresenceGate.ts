import type { SpeechPresenceGate } from "../../../core/AudioDetectionProviders.ts";
import { LocalSpeechPresenceGate } from "../../../services/vad/LocalSpeechPresenceGate.ts";
import { SherpaSpeechPresenceDetector } from "../../../services/vad/SherpaSpeechPresenceDetector.ts";

/** Browser's default local speech-presence provider; replace this factory to use another engine. */
export function createBrowserSpeechPresenceGate(): SpeechPresenceGate {
  return new LocalSpeechPresenceGate(new SherpaSpeechPresenceDetector({
    threshold: 0.5,
    minSpeechDuration: 0.15,
    minSilenceDuration: 0.3,
  }));
}
