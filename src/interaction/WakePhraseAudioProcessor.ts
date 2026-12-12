/** Audio operation required by wake-session policy; implementation is supplied by the composition root. */
export interface WakePhraseAudioProcessor {
  trimLeadingWakePhrase(
    audio: Blob,
    offsetMs: number,
    minRemainingMs: number,
  ): Promise<Blob | null>;
}
