/**
 * Stable contracts for captured speech, user expression turns and message delivery.
 *
 * Runtime scheduling and lifecycle policies are implemented by the corresponding
 * managers; concrete policy values are always injected at composition boundaries.
 */
import type { AudioPayload } from "../core/AudioPayload.ts";

import type { SpeechSegmentMetadata } from "../core/SpeechSegmentMetadata.ts";
export type { SpeechSegmentMetadata } from "../core/SpeechSegmentMetadata.ts";

/** Short-lived handoff from capture to KWS/ASR. Turn and delivery layers never own audio. */
export interface CapturedSpeechSegment {
  readonly metadata: SpeechSegmentMetadata;
  readonly audio: AudioPayload;
  /** Existing wall-clock speech-start value used by wake-window authorization. */
  readonly segmentStartedAtWallClock: number;
  /** 16 kHz sample-clock offset used to remove a wake phrase from this segment. */
  readonly segmentAudioStartSample: number;
}

export type SpeechRecognitionResult =
  | { readonly status: "recognized"; readonly text: string; readonly provider?: string }
  | { readonly status: "empty"; readonly provider?: string }
  | {
      readonly status: "failed";
      readonly error: { readonly code: string; readonly message: string };
      readonly provider?: string;
    };

/** Immutable recognition outcome joined to the original capture metadata. */
export interface SpeechSegment {
  readonly metadata: SpeechSegmentMetadata;
  readonly recognition: SpeechRecognitionResult;
}

/** Runs the complete post-capture pipeline in capture order. */
export interface SpeechSegmentSchedulerOptions {
  readonly maxPendingSegments: number;
  readonly onSegmentRegistered: (metadata: SpeechSegmentMetadata) => void;
  readonly onSegmentProcessingStarted?: (segmentId: string) => void;
  /** Records a capture as an explicit failed segment when backpressure rejects it. */
  readonly onSegmentRejected?: (
    metadata: SpeechSegmentMetadata,
    failure: { readonly code: string; readonly message: string },
  ) => void;
  readonly processCaptured: (segment: CapturedSpeechSegment, signal?: AbortSignal) => Promise<SpeechRecognitionResult>;
  readonly onRecognitionCompleted: (segmentId: string, result: SpeechRecognitionResult) => void;
  readonly onFault?: (fault: { readonly code: string; readonly message: string }) => void;
}

/** Two-phase registration prevents async KWS/ASR completion order from changing capture order. */
export interface SpeechSegmentScheduler {
  registerCaptured(segment: CapturedSpeechSegment): void;
  completeRecognition(segmentId: string, result: SpeechRecognitionResult): void;
  cancelSegment(segmentId: string, reason?: unknown): boolean;
  closeCaptureSession(captureSessionId: string): void;
  dispose(): void;
}

export type UserTurnState = "collecting" | "settling" | "finalized" | "incomplete";

export interface UserTurnSegmentFailure {
  readonly segmentId: string;
  readonly sequence: number;
  readonly code: string;
  readonly message: string;
}

/** A finalized expression is immutable; incomplete turns retain explicit failed segments. */
export interface UserTurn {
  readonly turnId: string;
  readonly captureSessionId: string;
  readonly state: "finalized" | "incomplete";
  readonly segmentIds: readonly string[];
  readonly text: string;
  readonly startedAtMonotonic: number;
  readonly endedAtMonotonic: number;
  readonly failures: readonly UserTurnSegmentFailure[];
}

export interface UserTurnManagerSnapshot {
  readonly state: "idle" | "collecting" | "settling";
  readonly pendingSegmentCount: number;
  readonly activeTurnId: string | null;
}

export interface UserTurnManager {
  registerSegment(metadata: SpeechSegmentMetadata): void;
  recordRejectedSegment(
    metadata: SpeechSegmentMetadata,
    failure: { readonly code: string; readonly message: string },
  ): void;
  completeSegment(segment: SpeechSegment): void;
  markSegmentProcessingStarted(segmentId: string): void;
  closeCaptureSession(captureSessionId: string): void;
  getSnapshot(): UserTurnManagerSnapshot;
  subscribe(listener: (turn: UserTurn) => void): () => void;
  dispose(): void;
}

export type DeliveryMessageState =
  | "queued"
  | "sending"
  | "waiting-reply"
  | "completed"
  | "failed"
  | "uncertain"
  | "abandoned"
  | "skipped";

interface DeliveryMessageBase {
  readonly messageId: string;
  /** Backend correlation identity; absent on legacy-uncorrelated deliveries. */
  readonly requestId?: string;
  /** Core conversation owning this restored request; absent for non-Core transports. */
  readonly conversationId?: string;
  /** Core Turn identity when restored from server state. */
  readonly turnId?: string;
  readonly state: DeliveryMessageState;
  readonly createdAt: number;
  readonly attemptedAt?: number;
  /** Local adapter acceptance only; this is not a remote acknowledgement. */
  readonly locallyAcceptedAt?: number;
  readonly completedAt?: number;
  readonly failure?: { readonly code: string; readonly message: string };
}

/**
 * A wake-only notification is a transport intent, not fabricated user text.
 * Its backend-specific representation belongs inside the selected adapter.
 */
export type DeliveryMessage =
  | (DeliveryMessageBase & {
      readonly source: "user-text" | "user-speech";
      readonly turnId?: string;
      readonly text: string;
    })
  | (DeliveryMessageBase & { readonly source: "wake-notification" });

export type NewDeliveryMessage =
  | { readonly source: "user-text" | "user-speech"; readonly turnId?: string; readonly conversationId?: string; readonly text: string }
  | { readonly source: "wake-notification" };

export interface MessageDeliverySnapshot {
  readonly connected: boolean;
  readonly queuedCount: number;
  readonly activeMessageId: string | null;
  readonly blockedByUncertainMessageId: string | null;
  readonly blockedByFailedMessageId: string | null;
  /** True when server recovery could not be completed safely; dispatch stays disabled. */
  readonly recoveryIncomplete?: boolean;
  readonly messages: readonly DeliveryMessage[];
}

export type UncertainMessageResolution = "confirmed-completed" | "confirmed-not-sent";

/** Local delivery contract; uncertain outcomes block automatic dispatch and retry. */
export interface MessageDeliveryManagerOptions {
  readonly maxPendingMessages: number;
  readonly now: () => number;
  readonly replyTimeoutMs: number;
  readonly scheduler: UserTurnTimerScheduler;
  /** true means locally accepted, not remotely acknowledged. */
  readonly send: (message: DeliveryMessage) => boolean;
  readonly onFault?: (fault: { readonly code: string; readonly message: string }) => void;
}

export interface MessageDeliveryManager {
  enqueue(message: NewDeliveryMessage): string | null;
  setConnectionState(connected: boolean): void;
  handleBackendMessage(text: string): void;
  handleBackendError(error: unknown): void;
  resolveUncertain(messageId: string, resolution: UncertainMessageResolution): boolean;
  retryFailed(messageId: string): boolean;
  skipFailed(messageId: string): boolean;
  getSnapshot(): MessageDeliverySnapshot;
  subscribe(listener: (snapshot: MessageDeliverySnapshot) => void): () => void;
  dispose(): void;
}

/** Injectable monotonic timer surface keeps turn-boundary tests deterministic. */
export interface UserTurnTimerScheduler {
  now(): number;
  schedule(callback: () => void, delayMs: number): unknown;
  cancel(handle: unknown): void;
}

/** All policy values are explicit; no hidden settling/timeout defaults. */
export interface UserTurnManagerOptions {
  readonly settlingMs: number;
  readonly recognitionTimeoutMs: number;
  readonly maxPendingSegments: number;
  readonly scheduler: UserTurnTimerScheduler;
  /** Cancels queued/in-flight segment work after the turn manager declares a timeout. */
  readonly onRecognitionTimeout?: (segmentId: string) => void;
}
