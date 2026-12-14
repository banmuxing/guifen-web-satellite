import { DefaultUserTurnManager } from "./UserTurnManager.ts";
import { OrderedSpeechSegmentScheduler } from "./OrderedSpeechSegmentScheduler.ts";
import type {
  CapturedSpeechSegment,
  SpeechRecognitionResult,
  SpeechSegment,
  SpeechSegmentMetadata,
  UserTurn,
  UserTurnManagerOptions,
} from "./SpeechTurnContracts.ts";

export interface SpeechTurnPipelineOptions extends UserTurnManagerOptions {
  readonly processCaptured: (segment: CapturedSpeechSegment, signal?: AbortSignal) => Promise<SpeechRecognitionResult>;
  readonly onTurn: (turn: UserTurn) => void;
  readonly onFault?: (fault: { readonly code: string; readonly message: string }) => void;
}

/**
 * Joins synchronous capture registration, ordered KWS/ASR processing and
 * immutable user-turn finalization without owning UI or backend delivery.
 */
export class SpeechTurnPipeline {
  private readonly turnManager: DefaultUserTurnManager;
  private readonly scheduler: OrderedSpeechSegmentScheduler;
  private readonly metadataBySegmentId = new Map<string, SpeechSegmentMetadata>();
  private readonly unsubscribe: () => void;
  private activeCaptureSessionId: string | null = null;
  private disposed = false;
  private readonly options: SpeechTurnPipelineOptions;

  constructor(options: SpeechTurnPipelineOptions) {
    this.options = options;
    let scheduler: OrderedSpeechSegmentScheduler | null = null;
    this.turnManager = new DefaultUserTurnManager({
      settlingMs: options.settlingMs,
      recognitionTimeoutMs: options.recognitionTimeoutMs,
      maxPendingSegments: options.maxPendingSegments,
      scheduler: options.scheduler,
      onRecognitionTimeout: (segmentId) => {
        this.metadataBySegmentId.delete(segmentId);
        scheduler?.cancelSegment(segmentId);
        options.onRecognitionTimeout?.(segmentId);
      },
    });
    this.unsubscribe = this.turnManager.subscribe((turn) => {
      try {
        this.options.onTurn(turn);
      } catch (error) {
        this.reportFault(
          "speech.turn-callback-failed",
          error instanceof Error ? error.message : "用户表达轮次回调失败",
        );
      }
    });
    this.scheduler = scheduler = new OrderedSpeechSegmentScheduler({
      maxPendingSegments: options.maxPendingSegments,
      onSegmentRegistered: (metadata) => {
        this.turnManager.registerSegment(metadata);
        this.metadataBySegmentId.set(metadata.segmentId, metadata);
      },
      onSegmentProcessingStarted: (segmentId) => {
        this.turnManager.markSegmentProcessingStarted(segmentId);
      },
      onSegmentRejected: (metadata, failure) => {
        this.turnManager.recordRejectedSegment(metadata, failure);
      },
      processCaptured: (segment, signal) => options.processCaptured(segment, signal),
      onRecognitionCompleted: (segmentId, result) => {
        const metadata = this.metadataBySegmentId.get(segmentId);
        if (!metadata) {
          this.reportFault("speech.turn-metadata-missing", "识别结果找不到对应的采集元数据");
          return;
        }
        this.metadataBySegmentId.delete(segmentId);
        const segment: SpeechSegment = { metadata, recognition: result };
        this.turnManager.completeSegment(segment);
      },
      onFault: (fault) => this.reportFault(fault.code, fault.message),
    });
  }

  registerCaptured(segment: CapturedSpeechSegment): void {
    if (this.disposed) return;
    const nextSessionId = segment.metadata.captureSessionId;
    if (
      this.activeCaptureSessionId !== null
      && this.activeCaptureSessionId !== nextSessionId
    ) {
      this.turnManager.closeCaptureSession(this.activeCaptureSessionId);
      this.scheduler.closeCaptureSession(this.activeCaptureSessionId);
    }
    this.activeCaptureSessionId = nextSessionId;
    this.scheduler.registerCaptured(segment);
  }

  closeCaptureSession(captureSessionId: string): void {
    if (this.disposed) return;
    this.turnManager.closeCaptureSession(captureSessionId);
    this.scheduler.closeCaptureSession(captureSessionId);
    if (this.activeCaptureSessionId === captureSessionId) {
      this.activeCaptureSessionId = null;
    }
  }

  get pendingSegmentCount(): number {
    return this.scheduler.pendingSegmentCount;
  }

  get isBusy(): boolean {
    return this.scheduler.pendingSegmentCount > 0
      || this.turnManager.getSnapshot().state !== "idle";
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    this.scheduler.dispose();
    this.turnManager.dispose();
    this.metadataBySegmentId.clear();
    this.activeCaptureSessionId = null;
  }

  private reportFault(code: string, message: string): void {
    try {
      this.options.onFault?.({ code, message });
    } catch {
      // Fault observers cannot break the ordered capture/recognition pipeline.
    }
  }
}
