/**
 * Identity and timing assigned when a speech segment leaves the capture layer.
 * Monotonic timestamps share the AudioFrameSource clock; wall-clock fields retain
 * compatibility with wake-window and diagnostic semantics.
 */
export interface SpeechSegmentMetadata {
  readonly segmentId: string;
  readonly captureSessionId: string;
  /** Strictly increasing within one capture session. */
  readonly sequence: number;
  /** Monotonic timestamps in milliseconds from the capture frame clock. */
  readonly startedAtMonotonic: number;
  readonly endedAtMonotonic: number;
  /** Wall-clock timestamp captured when the segment is emitted. */
  readonly capturedAtWallClock: number;
  readonly speechPresenceConfirmed: boolean;
  /** Existing VAD speech-duration semantics; not necessarily payload duration. */
  readonly durationMs: number;
}
