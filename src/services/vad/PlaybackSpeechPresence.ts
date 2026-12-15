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

export interface PlaybackSpeechBufferSegment {
  frames: Float32Array[];
  durationMs: number;
  segmentStartedAt: number;
  startedAtMonotonic: number;
  segmentAudioStartSample: number;
}

export interface PlaybackSpeechBufferUpdate {
  capturing: boolean;
  tooLong: boolean;
  segment: PlaybackSpeechBufferSegment | null;
}

/**
 * Keeps only a bounded rolling pre-roll during playback. When an RMS candidate
 * begins, the pre-roll is joined to the candidate frames so the first syllable
 * is not lost. This helper never creates a Blob or performs network work.
 */
export class PlaybackSpeechBuffer {
  private readonly preRoll: { readonly samples: Float32Array; readonly timestampMs: number }[] = [];
  private frames: Float32Array[] | null = null;
  private sampleCount = 0;
  private startedAt = 0;
  private startedAtMonotonic = 0;
  private startSample = 0;
  private discarding = false;
  private readonly preRollFrames: number;
  private readonly maxSpeechDurationMs: number;

  constructor(
    preRollFrames = 4,
    maxSpeechDurationMs = 20000,
  ) {
    this.preRollFrames = preRollFrames;
    this.maxSpeechDurationMs = maxSpeechDurationMs;
    if (!Number.isInteger(preRollFrames) || preRollFrames < 0) {
      throw new RangeError("播报插话预缓存帧数必须是非负整数");
    }
    if (!Number.isFinite(maxSpeechDurationMs) || maxSpeechDurationMs <= 0) {
      throw new RangeError("播报插话最大时长必须是正数");
    }
  }

  get isCapturing(): boolean {
    return this.frames !== null;
  }

  pushFrame(
    samples: Float32Array,
    result: VoiceActivityFrameResult,
    sampleRate: number,
    frameStartSample: number,
    now = Date.now(),
    timestampMs = now,
  ): PlaybackSpeechBufferUpdate {
    let tooLong = false;

    if (result.speechStarted) {
      const preRollSampleCount = this.preRoll.reduce((total, frame) => total + frame.samples.length, 0);
      this.startSample = Math.max(
        0,
        frameStartSample - Math.round(preRollSampleCount * 16000 / sampleRate),
      );
      this.frames = [
        ...this.preRoll.map((frame) => frame.samples.slice()),
        samples.slice(),
      ];
      this.sampleCount = preRollSampleCount + samples.length;
      this.startedAt = now;
      this.startedAtMonotonic = this.preRoll[0]?.timestampMs ?? timestampMs;
      this.preRoll.length = 0;
      this.discarding = false;
    } else if (this.frames) {
      this.frames.push(samples.slice());
      this.sampleCount += samples.length;
    } else if (!this.discarding) {
      this.rememberPreRoll(samples, timestampMs);
    }

    if (this.frames && (this.sampleCount / sampleRate) * 1000 > this.maxSpeechDurationMs) {
      this.frames = null;
      this.sampleCount = 0;
      this.startedAt = 0;
      this.startSample = 0;
      this.discarding = true;
      tooLong = true;
    }

    let segment: PlaybackSpeechBufferSegment | null = null;
    if (result.speechEnded) {
      if (this.frames && result.accepted) {
        segment = {
          frames: this.frames,
          durationMs: result.speechDurationMs,
          segmentStartedAt: this.startedAt,
          startedAtMonotonic: this.startedAtMonotonic,
          segmentAudioStartSample: this.startSample,
        };
      }
      this.clearCurrent();
      this.preRoll.length = 0;
    }

    return {
      capturing: this.frames !== null,
      tooLong,
      segment,
    };
  }

  reset(): void {
    this.clearCurrent();
    this.preRoll.length = 0;
  }

  private rememberPreRoll(samples: Float32Array, timestampMs: number): void {
    if (this.preRollFrames === 0) return;
    this.preRoll.push({ samples: samples.slice(), timestampMs });
    while (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
  }

  private clearCurrent(): void {
    this.frames = null;
    this.sampleCount = 0;
    this.startedAt = 0;
    this.startedAtMonotonic = 0;
    this.startSample = 0;
    this.discarding = false;
  }
}

/** Interrupt only after Sherpa confirms a sufficiently long active RMS candidate. */
export const PLAYBACK_INTERRUPT_MIN_SPEECH_DURATION_MS = 350;

export function shouldInterruptPlaybackSpeech(
  speechDetected: boolean,
  phase: VoiceActivityFrameResult["phase"],
  durationMs: number,
): boolean {
  return speechDetected
    && phase === "speech"
    && Number.isFinite(durationMs)
    && durationMs >= PLAYBACK_INTERRUPT_MIN_SPEECH_DURATION_MS;
}

/** Convert a completed playback-time candidate into a local diagnostic only. */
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
