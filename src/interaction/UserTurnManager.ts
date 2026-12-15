import type {
  SpeechRecognitionResult,
  SpeechSegment,
  SpeechSegmentMetadata,
  UserTurn,
  UserTurnManager,
  UserTurnManagerOptions,
  UserTurnManagerSnapshot,
  UserTurnSegmentFailure,
} from "./SpeechTurnContracts.ts";

interface MutableSegment {
  readonly metadata: SpeechSegmentMetadata;
  recognition: SpeechRecognitionResult | null;
  timeoutHandle: unknown | null;
}

interface MutableTurn {
  readonly turnId: string;
  readonly captureSessionId: string;
  readonly segments: Map<string, MutableSegment>;
  startedAtMonotonic: number;
  endedAtMonotonic: number;
  settlingDeadline: number;
  settlingHandle: unknown | null;
  sealed: boolean;
}

interface CaptureSession {
  lastSequence: number;
  closed: boolean;
  activeTurnId: string | null;
}

function validateOptions(options: UserTurnManagerOptions): void {
  if (!Number.isFinite(options.settlingMs) || options.settlingMs < 0) {
    throw new RangeError("轮次静默合并窗口必须是大于或等于 0 的有限数值");
  }
  if (!Number.isFinite(options.recognitionTimeoutMs) || options.recognitionTimeoutMs <= 0) {
    throw new RangeError("ASR 识别超时必须是大于 0 的有限数值");
  }
  if (!Number.isInteger(options.maxPendingSegments) || options.maxPendingSegments <= 0) {
    throw new RangeError("待识别片段上限必须是大于 0 的整数");
  }
}

function validateMetadata(metadata: SpeechSegmentMetadata): void {
  if (!metadata.segmentId.trim() || !metadata.captureSessionId.trim()) {
    throw new TypeError("语音片段 ID 和采集会话 ID 不能为空");
  }
  if (!Number.isInteger(metadata.sequence) || metadata.sequence < 0) {
    throw new RangeError("语音片段采集序号必须是大于或等于 0 的整数");
  }
  const timestamps = [
    metadata.startedAtMonotonic,
    metadata.endedAtMonotonic,
    metadata.capturedAtWallClock,
    metadata.durationMs,
  ];
  if (timestamps.some((value) => !Number.isFinite(value))) {
    throw new RangeError("语音片段时间元数据必须是有限数值");
  }
  if (metadata.endedAtMonotonic < metadata.startedAtMonotonic || metadata.durationMs < 0) {
    throw new RangeError("语音片段结束时间或持续时长无效");
  }
}

function sameMetadata(a: SpeechSegmentMetadata, b: SpeechSegmentMetadata): boolean {
  return a.segmentId === b.segmentId &&
    a.captureSessionId === b.captureSessionId &&
    a.sequence === b.sequence &&
    a.startedAtMonotonic === b.startedAtMonotonic &&
    a.endedAtMonotonic === b.endedAtMonotonic &&
    a.capturedAtWallClock === b.capturedAtWallClock &&
    a.speechPresenceConfirmed === b.speechPresenceConfirmed &&
    a.durationMs === b.durationMs;
}

/**
 * Groups already-captured speech segments into immutable user expression turns.
 * It owns no audio payloads and never depends on ASR completion order.
 */
export class DefaultUserTurnManager implements UserTurnManager {
  private readonly sessions = new Map<string, CaptureSession>();
  private readonly closedSessionIds = new Set<string>();
  private readonly closedSessionOrder: string[] = [];
  private static readonly MAX_CLOSED_SESSION_TOMBSTONES = 128;
  private readonly turns = new Map<string, MutableTurn>();
  private readonly segmentIndex = new Map<string, { turn: MutableTurn; segment: MutableSegment }>();
  private readonly listeners = new Set<(turn: UserTurn) => void>();
  private pendingSegmentCount = 0;
  private nextTurnNumber = 1;
  private disposed = false;
  private readonly options: UserTurnManagerOptions;

  constructor(options: UserTurnManagerOptions) {
    validateOptions(options);
    this.options = options;
  }

  registerSegment(metadata: SpeechSegmentMetadata): void {
    this.assertActive();
    validateMetadata(metadata);

    const existing = this.segmentIndex.get(metadata.segmentId);
    if (existing) {
      if (!sameMetadata(existing.segment.metadata, metadata)) {
        throw new Error(`语音片段 ID 冲突：${metadata.segmentId}`);
      }
      return;
    }

    if (this.pendingSegmentCount >= this.options.maxPendingSegments) {
      throw new Error("语音识别队列已达到容量上限");
    }

    if (this.closedSessionIds.has(metadata.captureSessionId)) {
      throw new Error(`采集会话已关闭：${metadata.captureSessionId}`);
    }

    let session = this.sessions.get(metadata.captureSessionId);
    if (!session) {
      session = { lastSequence: -1, closed: false, activeTurnId: null };
      this.sessions.set(metadata.captureSessionId, session);
    }
    if (session.closed) {
      throw new Error(`采集会话已关闭：${metadata.captureSessionId}`);
    }
    if (metadata.sequence <= session.lastSequence) {
      throw new Error("同一采集会话的片段序号必须严格递增");
    }

    let turn = session.activeTurnId ? this.turns.get(session.activeTurnId) ?? null : null;
    if (turn && metadata.startedAtMonotonic > turn.settlingDeadline) {
      this.sealTurn(turn);
      turn = null;
    }

    if (!turn) {
      turn = this.createTurn(metadata);
      session.activeTurnId = turn.turnId;
      this.turns.set(turn.turnId, turn);
    }

    const segment: MutableSegment = {
      metadata,
      recognition: null,
      timeoutHandle: null,
    };
    turn.segments.set(metadata.segmentId, segment);
    turn.startedAtMonotonic = Math.min(turn.startedAtMonotonic, metadata.startedAtMonotonic);
    turn.endedAtMonotonic = Math.max(turn.endedAtMonotonic, metadata.endedAtMonotonic);
    turn.settlingDeadline = Math.max(turn.settlingDeadline, metadata.endedAtMonotonic + this.options.settlingMs);
    session.lastSequence = metadata.sequence;
    this.segmentIndex.set(metadata.segmentId, { turn, segment });
    this.pendingSegmentCount += 1;

    this.scheduleSettling(turn);
  }

  recordRejectedSegment(
    metadata: SpeechSegmentMetadata,
    failure: { readonly code: string; readonly message: string },
  ): void {
    this.assertActive();
    validateMetadata(metadata);
    if (this.segmentIndex.has(metadata.segmentId)) return;
    if (this.closedSessionIds.has(metadata.captureSessionId)) {
      throw new Error(`采集会话已关闭：${metadata.captureSessionId}`);
    }

    let session = this.sessions.get(metadata.captureSessionId);
    if (!session) {
      session = { lastSequence: -1, closed: false, activeTurnId: null };
      this.sessions.set(metadata.captureSessionId, session);
    }
    if (session.closed || metadata.sequence <= session.lastSequence) {
      throw new Error("被拒绝的语音片段属于已关闭会话或序号倒退");
    }

    let turn = session.activeTurnId ? this.turns.get(session.activeTurnId) ?? null : null;
    if (turn && metadata.startedAtMonotonic > turn.settlingDeadline) {
      this.sealTurn(turn);
      turn = null;
    }
    if (!turn) {
      turn = this.createTurn(metadata);
      session.activeTurnId = turn.turnId;
      this.turns.set(turn.turnId, turn);
    }

    turn.segments.set(metadata.segmentId, {
      metadata,
      recognition: {
        status: "failed",
        error: failure,
      },
      timeoutHandle: null,
    });
    turn.startedAtMonotonic = Math.min(turn.startedAtMonotonic, metadata.startedAtMonotonic);
    turn.endedAtMonotonic = Math.max(turn.endedAtMonotonic, metadata.endedAtMonotonic);
    turn.settlingDeadline = Math.max(turn.settlingDeadline, metadata.endedAtMonotonic + this.options.settlingMs);
    session.lastSequence = metadata.sequence;

    // Backpressure means part of the user's expression was not captured for
    // processing. Seal the turn so a partial transcript can never auto-send.
    this.sealTurn(turn);
  }

  markSegmentProcessingStarted(segmentId: string): void {
    this.assertActive();
    const indexed = this.segmentIndex.get(segmentId);
    if (!indexed || indexed.segment.recognition !== null || indexed.segment.timeoutHandle !== null) return;
    indexed.segment.timeoutHandle = this.options.scheduler.schedule(
      () => this.handleRecognitionTimeout(segmentId),
      this.options.recognitionTimeoutMs,
    );
  }

  completeSegment(segment: SpeechSegment): void {
    this.assertActive();
    const indexed = this.segmentIndex.get(segment.metadata.segmentId);
    if (!indexed) return;
    if (!sameMetadata(indexed.segment.metadata, segment.metadata)) {
      throw new Error(`识别结果与已登记片段元数据不匹配：${segment.metadata.segmentId}`);
    }
    if (indexed.segment.recognition !== null) return;

    indexed.segment.recognition = segment.recognition;
    this.pendingSegmentCount = Math.max(0, this.pendingSegmentCount - 1);
    this.cancelHandle(indexed.segment.timeoutHandle);
    indexed.segment.timeoutHandle = null;
    this.finalizeIfReady(indexed.turn);
  }

  closeCaptureSession(captureSessionId: string): void {
    this.assertActive();
    const session = this.sessions.get(captureSessionId);
    if (!session || session.closed) return;
    session.closed = true;
    session.activeTurnId = null;
    this.rememberClosedSession(captureSessionId);

    for (const turn of this.turns.values()) {
      if (turn.captureSessionId !== captureSessionId) continue;
      turn.sealed = true;
      this.cancelHandle(turn.settlingHandle);
      turn.settlingHandle = null;
      // Closing capture seals the turn but does not cancel in-flight KWS/ASR.
      // Pending results may still complete for this old session; their own timeout
      // converts them to explicit failures if they never return.
      this.finalizeIfReady(turn);
    }
    this.cleanupClosedSessionIfIdle(captureSessionId);
  }

  getSnapshot(): UserTurnManagerSnapshot {
    const activeTurns = [...this.turns.values()].filter((turn) => !turn.sealed);
    const waitingTurns = [...this.turns.values()].filter((turn) => turn.sealed);
    const current = activeTurns.at(-1) ?? waitingTurns.at(-1) ?? null;
    return {
      state: activeTurns.length > 0 ? "collecting" : waitingTurns.length > 0 ? "settling" : "idle",
      pendingSegmentCount: this.pendingSegmentCount,
      activeTurnId: current?.turnId ?? null,
    };
  }

  subscribe(listener: (turn: UserTurn) => void): () => void {
    if (this.disposed) return () => undefined;
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const turn of this.turns.values()) {
      this.cancelHandle(turn.settlingHandle);
      for (const segment of turn.segments.values()) {
        this.cancelHandle(segment.timeoutHandle);
      }
    }
    this.listeners.clear();
    this.sessions.clear();
    this.closedSessionIds.clear();
    this.closedSessionOrder.length = 0;
    this.turns.clear();
    this.segmentIndex.clear();
    this.pendingSegmentCount = 0;
  }

  private createTurn(metadata: SpeechSegmentMetadata): MutableTurn {
    return {
      turnId: `turn-${this.nextTurnNumber++}`,
      captureSessionId: metadata.captureSessionId,
      segments: new Map(),
      startedAtMonotonic: metadata.startedAtMonotonic,
      endedAtMonotonic: metadata.endedAtMonotonic,
      settlingDeadline: metadata.endedAtMonotonic + this.options.settlingMs,
      settlingHandle: null,
      sealed: false,
    };
  }

  private scheduleSettling(turn: MutableTurn): void {
    this.cancelHandle(turn.settlingHandle);
    const delay = Math.max(0, turn.settlingDeadline - this.options.scheduler.now());
    turn.settlingHandle = this.options.scheduler.schedule(() => {
      turn.settlingHandle = null;
      this.sealTurn(turn);
    }, delay);
  }

  private sealTurn(turn: MutableTurn): void {
    if (turn.sealed) return;
    turn.sealed = true;
    this.cancelHandle(turn.settlingHandle);
    turn.settlingHandle = null;
    const session = this.sessions.get(turn.captureSessionId);
    if (session?.activeTurnId === turn.turnId) session.activeTurnId = null;
    this.finalizeIfReady(turn);
  }

  private handleRecognitionTimeout(segmentId: string): void {
    if (this.disposed) return;
    const indexed = this.segmentIndex.get(segmentId);
    if (!indexed || indexed.segment.recognition !== null) return;
    indexed.segment.timeoutHandle = null;
    indexed.segment.recognition = {
      status: "failed",
      error: {
        code: "asr.recognition-timeout",
        message: "语音识别等待超时",
      },
    };
    this.pendingSegmentCount = Math.max(0, this.pendingSegmentCount - 1);
    try {
      this.options.onRecognitionTimeout?.(segmentId);
    } catch {
      // Timeout cleanup observers must not prevent the turn from becoming terminal.
    }
    this.finalizeIfReady(indexed.turn);
  }

  private finalizeIfReady(turn: MutableTurn): void {
    if (!turn.sealed) return;
    const entries = [...turn.segments.values()].sort(
      (a, b) => a.metadata.sequence - b.metadata.sequence,
    );
    if (entries.some((entry) => entry.recognition === null)) return;

    this.turns.delete(turn.turnId);
    for (const entry of entries) {
      this.segmentIndex.delete(entry.metadata.segmentId);
      this.cancelHandle(entry.timeoutHandle);
      entry.timeoutHandle = null;
    }

    const failures: UserTurnSegmentFailure[] = [];
    const textParts: string[] = [];
    for (const entry of entries) {
      const result = entry.recognition;
      if (!result) continue;
      if (result.status === "recognized") {
        const text = result.text.trim();
        if (text) textParts.push(text);
      } else if (result.status === "failed") {
        failures.push({
          segmentId: entry.metadata.segmentId,
          sequence: entry.metadata.sequence,
          code: result.error.code,
          message: result.error.message,
        });
      }
    }

    const finalizedTurn: UserTurn = Object.freeze({
      turnId: turn.turnId,
      captureSessionId: turn.captureSessionId,
      state: failures.length > 0 ? "incomplete" : "finalized",
      segmentIds: Object.freeze(entries.map((entry) => entry.metadata.segmentId)),
      text: textParts.join(" "),
      startedAtMonotonic: turn.startedAtMonotonic,
      endedAtMonotonic: turn.endedAtMonotonic,
      failures: Object.freeze(failures),
    });

    for (const listener of this.listeners) {
      try {
        listener(finalizedTurn);
      } catch {
        // One consumer must not prevent other subscribers from receiving a finalized turn.
      }
    }
    this.cleanupClosedSessionIfIdle(turn.captureSessionId);
  }

  private rememberClosedSession(captureSessionId: string): void {
    if (this.closedSessionIds.has(captureSessionId)) return;
    this.closedSessionIds.add(captureSessionId);
    this.closedSessionOrder.push(captureSessionId);
    while (this.closedSessionOrder.length > DefaultUserTurnManager.MAX_CLOSED_SESSION_TOMBSTONES) {
      const oldest = this.closedSessionOrder.shift();
      if (oldest !== undefined) this.closedSessionIds.delete(oldest);
    }
  }

  private cleanupClosedSessionIfIdle(captureSessionId: string): void {
    const session = this.sessions.get(captureSessionId);
    if (!session?.closed) return;
    for (const turn of this.turns.values()) {
      if (turn.captureSessionId === captureSessionId) return;
    }
    this.sessions.delete(captureSessionId);
  }

  private cancelHandle(handle: unknown | null): void {
    if (handle !== null) this.options.scheduler.cancel(handle);
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("UserTurnManager 已销毁");
  }
}
