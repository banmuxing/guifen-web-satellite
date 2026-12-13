import { SerialTaskQueue } from "./SerialTaskQueue.ts";
import type {
  CapturedSpeechSegment,
  SpeechRecognitionResult,
  SpeechSegmentMetadata,
  SpeechSegmentScheduler,
  SpeechSegmentSchedulerOptions,
} from "./SpeechTurnContracts.ts";

interface PendingSegment {
  readonly metadata: SpeechSegmentMetadata;
  segment: CapturedSpeechSegment | null;
}

/**
 * Serializes the complete post-capture pipeline, not just the ASR request.
 * Registration is synchronous; KWS flush and ASR execute in capture order.
 */
export class OrderedSpeechSegmentScheduler implements SpeechSegmentScheduler {
  private readonly queue = new SerialTaskQueue();
  private readonly pending = new Map<string, PendingSegment>();
  private readonly lastSequenceBySession = new Map<string, number>();
  private disposed = false;
  private readonly options: SpeechSegmentSchedulerOptions;

  constructor(options: SpeechSegmentSchedulerOptions) {
    if (!Number.isInteger(options.maxPendingSegments) || options.maxPendingSegments <= 0) {
      throw new RangeError("待处理语音片段上限必须是大于 0 的整数");
    }
    this.options = options;
  }

  get pendingSegmentCount(): number {
    return this.pending.size;
  }

  registerCaptured(segment: CapturedSpeechSegment): void {
    this.assertActive();
    this.validateSegment(segment);

    const { metadata } = segment;
    const existing = this.pending.get(metadata.segmentId);
    if (existing) {
      if (!this.sameMetadata(existing.metadata, metadata)) {
        throw new Error(`语音片段 ID 冲突：${metadata.segmentId}`);
      }
      return;
    }

    if (this.pending.size >= this.options.maxPendingSegments) {
      this.reportFault(
        "speech.segment-queue-full",
        "语音片段处理队列已达到容量上限",
      );
      throw new Error("语音片段处理队列已达到容量上限");
    }

    const lastSequence = this.lastSequenceBySession.get(metadata.captureSessionId) ?? -1;
    if (metadata.sequence <= lastSequence) {
      throw new Error("同一采集会话的片段序号必须严格递增");
    }

    // This callback must register metadata with UserTurnManager synchronously.
    // If it rejects the segment, do not consume its sequence or enqueue audio.
    this.options.onSegmentRegistered(metadata);

    const pending: PendingSegment = {
      metadata,
      segment,
    };
    this.lastSequenceBySession.set(metadata.captureSessionId, metadata.sequence);
    this.pending.set(metadata.segmentId, pending);

    // The entire callback is serialized, including its asynchronous KWS flush.
    // A failed segment is converted to a terminal result and cannot block later work.
    void this.queue.enqueue(async () => {
      if (this.disposed || this.pending.get(metadata.segmentId) !== pending) return;
      const captured = pending.segment;
      if (!captured) return;

      try {
        const result = await this.options.processCaptured(captured);
        this.completeRecognition(metadata.segmentId, result);
      } catch (error) {
        this.completeRecognition(metadata.segmentId, {
          status: "failed",
          error: {
            code: "speech.segment-processing-failed",
            message: error instanceof Error ? error.message : "语音片段处理失败",
          },
        });
      }
    });
  }

  completeRecognition(segmentId: string, result: SpeechRecognitionResult): void {
    if (this.disposed) return;
    const pending = this.pending.get(segmentId);
    if (!pending) return;

    // Remove before notifying consumers so duplicate/re-entrant completions are harmless.
    this.pending.delete(segmentId);
    pending.segment = null;

    try {
      this.options.onRecognitionCompleted(segmentId, result);
    } catch (error) {
      this.reportFault(
        "speech.segment-completion-callback-failed",
        error instanceof Error ? error.message : "语音识别结果回填失败",
      );
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const pending of this.pending.values()) {
      // Queued tasks retain their entry, not the audio payload, after disposal.
      pending.segment = null;
    }
    this.pending.clear();
    this.lastSequenceBySession.clear();
  }

  private validateSegment(segment: CapturedSpeechSegment): void {
    const metadata = segment?.metadata;
    if (!metadata || !segment.audio?.bytes) {
      throw new TypeError("语音片段必须包含元数据和音频载荷");
    }
    if (!metadata.segmentId.trim() || !metadata.captureSessionId.trim()) {
      throw new TypeError("语音片段 ID 和采集会话 ID 不能为空");
    }
    if (!Number.isInteger(metadata.sequence) || metadata.sequence < 0) {
      throw new RangeError("语音片段采集序号必须是大于或等于 0 的整数");
    }
    if (
      !Number.isFinite(metadata.startedAtMonotonic) ||
      !Number.isFinite(metadata.endedAtMonotonic) ||
      !Number.isFinite(metadata.capturedAtWallClock) ||
      !Number.isFinite(metadata.durationMs) ||
      metadata.endedAtMonotonic < metadata.startedAtMonotonic ||
      metadata.durationMs < 0
    ) {
      throw new RangeError("语音片段时间元数据无效");
    }
  }

  private sameMetadata(a: SpeechSegmentMetadata, b: SpeechSegmentMetadata): boolean {
    return a.segmentId === b.segmentId &&
      a.captureSessionId === b.captureSessionId &&
      a.sequence === b.sequence &&
      a.startedAtMonotonic === b.startedAtMonotonic &&
      a.endedAtMonotonic === b.endedAtMonotonic &&
      a.capturedAtWallClock === b.capturedAtWallClock &&
      a.speechPresenceConfirmed === b.speechPresenceConfirmed &&
      a.durationMs === b.durationMs;
  }

  private reportFault(code: string, message: string): void {
    try {
      this.options.onFault?.({ code, message });
    } catch {
      // Diagnostic callbacks must not break the speech pipeline.
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("SpeechSegmentScheduler 已销毁");
  }
}
