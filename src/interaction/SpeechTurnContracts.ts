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
  | {
      readonly status: "recognized";
      readonly text: string;
      readonly provider?: string;
    }
  | {
      readonly status: "empty";
      readonly provider?: string;
    }
  | {
      readonly status: "failed";
      readonly error: {
        readonly code: string;
        readonly message: string;
      };
      readonly provider?: string;
    };

/** Immutable recognition outcome joined to the original capture metadata. */
export interface SpeechSegment {
  readonly metadata: SpeechSegmentMetadata;
  readonly recognition: SpeechRecognitionResult;
}

/**
 * Runs the complete post-capture pipeline in capture order. The processor should
 * include asynchronous KWS flush/authorization and ASR so those awaits cannot
 * reorder segments before they reach recognition.
 */
export interface SpeechSegmentSchedulerOptions {
  /** Hard backpressure limit across queued and currently processing segments. */
  readonly maxPendingSegments: number;
  /** Called synchronously before any asynchronous processing begins. */
  readonly onSegmentRegistered: (metadata: SpeechSegmentMetadata) => void;
  /** Runs KWS/authorization/ASR for one captured segment. */
  readonly processCaptured: (segment: CapturedSpeechSegment) => Promise<SpeechRecognitionResult>;
  /** Joins the terminal recognition result back to the registered segment ID. */
  readonly onRecognitionCompleted: (segmentId: string, result: SpeechRecognitionResult) => void;
  /** Reports callback/registration faults without breaking later queued work. */
  readonly onFault?: (fault: { readonly code: string; readonly message: string }) => void;
}

/** Two-phase registration prevents async KWS/ASR completion order from changing capture order. */
export interface SpeechSegmentScheduler {
  registerCaptured(segment: CapturedSpeechSegment): void;
  completeRecognition(segmentId: string, result: SpeechRecognitionResult): void;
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
  /** Segment IDs are ordered by capture sequence, not recognition completion time. */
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
  /** Register at capture time, before any asynchronous wake-word flush or ASR work. */
  registerSegment(metadata: SpeechSegmentMetadata): void;
  /** Complete only a previously registered segment; duplicate completions are idempotent. */
  completeSegment(segment: SpeechSegment): void;
  /** Close a capture lifecycle boundary; late results must not enter a later session. */
  closeCaptureSession(captureSessionId: string): void;
  getSnapshot(): UserTurnManagerSnapshot;
  subscribe(listener: (turn: UserTurn) => void): () => void;
  dispose(): void;
}

export type DeliveryMessageSource = "user-text" | "user-speech" | "wake-notification";

export type DeliveryMessageState =
  | "queued"
  | "sending"
  | "waiting-reply"
  | "completed"
  | "failed"
  | "uncertain";

export interface DeliveryMessage {
  readonly messageId: string;
  readonly source: DeliveryMessageSource;
  readonly turnId?: string;
  /** Frozen at enqueue time; never aliases the editable input field. */
  readonly text: string;
  readonly state: DeliveryMessageState;
  readonly createdAt: number;
  readonly attemptedAt?: number;
  /** Local adapter acceptance only; this is not a remote acknowledgement. */
  readonly locallyAcceptedAt?: number;
  readonly completedAt?: number;
  readonly failure?: {
    readonly code: string;
    readonly message: string;
  };
}

export interface NewDeliveryMessage {
  readonly source: DeliveryMessageSource;
  readonly turnId?: string;
  readonly text: string;
}

export interface MessageDeliverySnapshot {
  readonly connected: boolean;
  readonly queuedCount: number;
  readonly activeMessageId: string | null;
  readonly blockedByUncertainMessageId: string | null;
  readonly messages: readonly DeliveryMessage[];
}

export type UncertainMessageResolution =
  | "confirmed-completed"
  | "confirmed-not-sent";

/**
 * Local delivery contract. With the current backend protocol, uncertain outcomes
 * must block automatic dispatch/retry until explicitly resolved.
 */
export interface MessageDeliveryManagerOptions {
  /** Maximum number of queued, sending, waiting or uncertain messages. */
  readonly maxPendingMessages: number;
  /** Wall-clock source used only for diagnostics and display timestamps. */
  readonly now: () => number;
  /** Explicit wait limit before an uncorrelated backend request becomes uncertain. */
  readonly replyTimeoutMs: number;
  readonly scheduler: UserTurnTimerScheduler;
  /** One transport attempt. true means locally accepted, not remotely acknowledged. */
  readonly send: (message: DeliveryMessage) => boolean;
  readonly onFault?: (fault: { readonly code: string; readonly message: string }) => void;
}

export interface MessageDeliveryManager {
  enqueue(message: NewDeliveryMessage): string | null;
  setConnectionState(connected: boolean): void;
  handleBackendMessage(text: string): void;
  handleBackendError(error: unknown): void;
  resolveUncertain(messageId: string, resolution: UncertainMessageResolution): boolean;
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
  /** Quiet window after the latest captured segment, measured on the capture clock. */
  readonly settlingMs: number;
  /** Maximum time an ASR result may remain pending before becoming an explicit failure. */
  readonly recognitionTimeoutMs: number;
  /** Backpressure limit for registered segments that have not reached an ASR terminal result. */
  readonly maxPendingSegments: number;
  readonly scheduler: UserTurnTimerScheduler;
}
