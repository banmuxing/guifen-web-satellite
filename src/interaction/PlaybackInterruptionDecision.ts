/**
 * Pure policy for deciding whether recognized speech should interrupt TTS.
 * Audio capture, ASR authorization, and playback control remain outside this module.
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
  /** Positive result from local KWS; this module never infers wake words from text. */
  wakeWordDetected?: boolean;
}

/**
 * Deliberately small allowlist of unambiguous standalone vocal fillers.
 * Short meaningful utterances such as "停", "等", and "继续" remain actionable.
 */
const STANDALONE_FILLER_PATTERN = /^(?:嗯+|啊+|哦+|喔+|呃+|额+|咳+|咳嗽|咳嗽声|清嗓(?:子)?|唉+)$/u;

export function normalizeInterruptionTranscript(transcript: string | null | undefined): string {
  if (typeof transcript !== "string") return "";
  return transcript
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

/** Local KWS has priority over all transcript-based decisions. */
export function decidePlaybackInterruption(
  input: PlaybackInterruptionInput,
): PlaybackInterruptionDecision {
  const normalizedTranscript = normalizeInterruptionTranscript(input.transcript);

  if (input.wakeWordDetected === true) {
    return { action: "interrupt", reason: "wake-word", normalizedTranscript };
  }

  if (!normalizedTranscript) {
    return { action: "ignore", reason: "non-speech", normalizedTranscript };
  }

  if (STANDALONE_FILLER_PATTERN.test(normalizedTranscript)) {
    return { action: "ignore", reason: "filler-only", normalizedTranscript };
  }

  return { action: "interrupt", reason: "meaningful-transcript", normalizedTranscript };
}
