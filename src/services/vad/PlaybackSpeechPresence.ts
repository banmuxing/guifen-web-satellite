import type { VoiceActivityFrameResult } from "./VoiceActivityDetector.ts";

export interface PlaybackSpeechPresenceObservation {
  /** RMS 检测器确认这是一个达到最短时长的候选片段。 */
  candidateAccepted: boolean;
  /** 候选片段同时通过 Sherpa Silero 人声存在性检测。 */
  speechDetected: boolean;
  durationMs: number;
}

export interface PlaybackSpeechPresenceGate {
  consumeSegment(): boolean;
}

/**
 * Convert a completed playback-time candidate into a local diagnostic only.
 * This helper deliberately has no audio/blob, ASR, or backend dependencies.
 */
export function resolvePlaybackSpeechPresence(
  result: VoiceActivityFrameResult,
  gate: PlaybackSpeechPresenceGate,
): PlaybackSpeechPresenceObservation | null {
  if (!result.speechEnded) return null;
  const modelDetected = gate.consumeSegment();
  return {
    candidateAccepted: result.accepted,
    speechDetected: result.accepted && modelDetected,
    durationMs: result.speechDurationMs,
  };
}
