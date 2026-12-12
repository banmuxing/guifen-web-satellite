/** Audio operation required by wake-session policy; implementation is supplied by the composition root. */
import type { AudioPayload } from "../core/AudioPayload.ts";
export interface WakePhraseAudioProcessor {
  trimLeadingWakePhrase(
    audio: AudioPayload,
    offsetMs: number,
    minRemainingMs: number,
  ): Promise<AudioPayload | null>;
}
