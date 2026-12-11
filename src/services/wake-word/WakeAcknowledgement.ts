/**
 * A short grace period lets a follow-up command begin before we ask the hub
 * to produce a wake-only acknowledgement.
 */
export const WAKE_ACKNOWLEDGEMENT_DELAY_MS = 900;

/** Acknowledgement is needed only when this utterance contains the wake word but no command audio. */
export function shouldRequestWakeAcknowledgement(
  wakeInThisUtterance: boolean,
  commandAudioAvailable: boolean,
): boolean {
  return wakeInThisUtterance && !commandAudioAvailable;
}
