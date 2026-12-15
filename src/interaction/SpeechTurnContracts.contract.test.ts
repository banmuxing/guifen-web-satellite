/**
 * Compile-time contract fixtures. Included in the application TypeScript build;
 * intentionally not imported by the runtime.
 */
import type { AudioPayload } from "../core/AudioPayload.ts";
import type {
  CapturedSpeechSegment,
  DeliveryMessage,
  MessageDeliveryManager,
  NewDeliveryMessage,
  SpeechRecognitionResult,
  SpeechSegment,
  SpeechSegmentMetadata,
  SpeechSegmentScheduler,
  UserTurn,
  UserTurnManager,
} from "./SpeechTurnContracts.ts";

const metadata: SpeechSegmentMetadata = {
  segmentId: "segment-1",
  captureSessionId: "capture-1",
  sequence: 1,
  startedAtMonotonic: 10,
  endedAtMonotonic: 810,
  capturedAtWallClock: 1_800_000_000_000,
  speechPresenceConfirmed: true,
  durationMs: 800,
};

const audio: AudioPayload = {
  bytes: new ArrayBuffer(8),
  mimeType: "audio/wav",
};

export const capturedSegmentFixture: CapturedSpeechSegment = {
  metadata,
  audio,
  segmentStartedAtWallClock: 1_800_000_000_000,
  segmentAudioStartSample: 0,
};

export const recognizedSegmentFixture: SpeechSegment = {
  metadata,
  recognition: {
    status: "recognized",
    text: "你好",
    provider: "test",
  },
};

export const emptyRecognitionFixture: SpeechRecognitionResult = {
  status: "empty",
};

export const failedRecognitionFixture: SpeechRecognitionResult = {
  status: "failed",
  error: {
    code: "asr.unavailable",
    message: "识别服务暂时不可用",
  },
};

export const incompleteTurnFixture: UserTurn = {
  turnId: "turn-1",
  captureSessionId: metadata.captureSessionId,
  state: "incomplete",
  segmentIds: ["segment-1"],
  text: "",
  startedAtMonotonic: metadata.startedAtMonotonic,
  endedAtMonotonic: metadata.endedAtMonotonic,
  failures: [{
    segmentId: "segment-1",
    sequence: metadata.sequence,
    code: "asr.unavailable",
    message: "识别服务暂时不可用",
  }],
};

export const newSpeechMessageFixture: NewDeliveryMessage = {
  source: "user-speech",
  turnId: incompleteTurnFixture.turnId,
  text: "下一步",
};

export const queuedMessageFixture: DeliveryMessage = {
  messageId: "message-1",
  source: "user-text",
  text: "你好",
  state: "queued",
  createdAt: 1_800_000_000_000,
};

export const schedulerContractFixture: SpeechSegmentScheduler = {
  registerCaptured: (_segment) => undefined,
  completeRecognition: (_segmentId, _result) => undefined,
  cancelSegment: (_segmentId, _reason) => true,
  closeCaptureSession: (_captureSessionId) => undefined,
  dispose: () => undefined,
};

export const turnManagerContractFixture: UserTurnManager = {
  registerSegment: (_value) => undefined,
  recordRejectedSegment: (_metadata, _failure) => undefined,
  completeSegment: (_value) => undefined,
  markSegmentProcessingStarted: (_segmentId) => undefined,
  closeCaptureSession: (_id) => undefined,
  getSnapshot: () => ({
    state: "idle",
    pendingSegmentCount: 0,
    activeTurnId: null,
  }),
  subscribe: (_listener) => () => undefined,
  dispose: () => undefined,
};

export const deliveryManagerContractFixture: MessageDeliveryManager = {
  enqueue: (_message) => "message-1",
  setConnectionState: (_connected) => undefined,
  handleBackendMessage: (_text) => undefined,
  handleBackendError: (_error) => undefined,
  resolveUncertain: (_messageId, _resolution) => true,
  retryFailed: (_messageId) => true,
  skipFailed: (_messageId) => true,
  getSnapshot: () => ({
    connected: false,
    queuedCount: 0,
    activeMessageId: null,
    blockedByUncertainMessageId: null,
    blockedByFailedMessageId: null,
    messages: [queuedMessageFixture],
  }),
  subscribe: (_listener) => () => undefined,
  dispose: () => undefined,
};

// Compile-time negative checks: the discriminated recognition union and readonly
// identity/order fields must prevent invalid or mutable contract usage.
// @ts-expect-error empty recognition must not carry transcript text
export const invalidEmptyRecognition: SpeechRecognitionResult = { status: "empty", text: "误用" };

// @ts-expect-error capture sequence is immutable after the segment is registered
metadata.sequence = 2;

// @ts-expect-error a speech message requires a source from the declared union
export const invalidMessageSource: NewDeliveryMessage = { source: "voice", text: "你好" };
