/**
 * Pure policy for deciding whether recognized speech should interrupt TTS.
 *
 * This module deliberately does not inspect audio, authorize ASR, or control
 * playback. Local KWS remains a separate higher-priority signal supplied by
 * the caller through wakeWordDetected.
 */

export type PlaybackInterruptionDecision =
  | {
      action: "interrupt";
      reason: "wake-word" | "meaningful-transcript";
      normalizedTranscript: string;
    }
  | {
      action: "ignore";
      reason: "non-speech" | "filler-only";
      normalizedTranscript: string;
    };

export interface PlaybackInterruptionInput {
  transcript?: string | null;
  /** A positive result from the local KWS engine; never inferred by this module. */
  wakeWordDetected?: boolean;
}

/**
 * Only unambiguous standalone vocal fillers are ignored.
 *
 * Keep this list intentionally small: words such as "好", "行", "停", "等",
 * and other short utterances may carry real intent and must not be rejected
 * merely because they are brief.
 */
const STANDALONE_FILLER_PATTERN = /^(?:嗯+|啊+|哦+|喔+|呃+|额+|咳+|唉+)$/u;

export function normalizeInterruptionTranscript(transcript: string | null | undefined): string {
  if (typeof transcript !== "string") return "";
  return transcript
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\\s\\p{P}\\p{S}]+/gu, "")
    .trim();
}

/**
 * Decide whether a completed candidate should stop the current TTS playback.
 *
 * KWS is intentionally checked first so a confirmed local wake word is never
 * delayed by transcript cleanup or ASR wording.
 */
export function decidePlaybackInterruption(
  input: PlaybackInterruptionInput,
): PlaybackInterruptionDecision {
  const normalizedTranscript = normalizeInterruptionTranscript(input.transcript);

  if (input.wakeWordDetected === true) {
    return {
      action: "interrupt",
      reason: "wake-word",
      normalizedTranscript,
    };
  }

  if (!normalizedTranscript) {
    return {
      action: "ignore",
      reason: "non-speech",
      normalizedTranscript,
    };
  }

  if (STANDALONE_FILLER_PATTERN.test(normalizedTranscript)) {
    return {
      action: "ignore",
      reason: "filler-only",
      normalizedTranscript,
    };
  }

  return {
    action: "interrupt",
    reason: "meaningful-transcript",
    normalizedTranscript,
  };
}
