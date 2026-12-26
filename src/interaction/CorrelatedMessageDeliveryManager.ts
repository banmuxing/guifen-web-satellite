import type { BackendEvent, BackendRequest } from "../core/BackendProtocol.ts";
import type { CorrelatedPendingRequest } from "../core/CorrelatedBackendAdapter.ts";
import type { CorrelatedBackendTransport } from "../core/CorrelatedBackendAdapter.ts";
import { isBackendEvent, isRequestIdCorrelation } from "../core/BackendProtocol.ts";
import { BackendRequestTracker, type TrackedBackendRequest } from "../core/BackendRequestTracker.ts";
import type { DeliveryMessage, MessageDeliverySnapshot, NewDeliveryMessage, UserTurnTimerScheduler } from "./SpeechTurnContracts.ts";
import type { CoreDeliveryOutboxStore } from "./CoreDeliveryOutbox.ts";

export interface CorrelatedMessageDeliveryOptions extends CorrelatedBackendTransport {
  readonly maxPendingMessages: number;
  /** Maximum terminal delivery records retained for diagnostics/UI snapshots. */
  readonly maxHistoryMessages: number;
  readonly maxTrackedRequests: number;
  readonly maxSeenEventIds: number;
  readonly replyTimeoutMs: number;
  readonly now: () => number;
  readonly scheduler: UserTurnTimerScheduler;
  readonly createRequestId: () => string;
  readonly outbox?: CoreDeliveryOutboxStore;
  /** Full ordered request snapshot; consumers replace the rendered reply for this requestId. */
  readonly onRequestUpdate?: (request: TrackedBackendRequest, message?: DeliveryMessage) => void;
  readonly onUnsolicited?: (event: Extract<BackendEvent, { type: "assistant.unsolicited" }>) => void;
  readonly onNotificationAccepted?: (notificationId: string) => void;
  readonly onFault?: (fault: { readonly code: string; readonly message: string; readonly requestId?: string }) => void;
}

/**
 * Strict request-id delivery mode. It is intentionally separate from the legacy
 * single-final manager: plain text callbacks can never complete a correlated request.
 */
export class CorrelatedMessageDeliveryManager {
  private readonly messages: DeliveryMessage[] = [];
  private readonly listeners = new Set<(snapshot: MessageDeliverySnapshot) => void>();
  private readonly requestToMessage = new Map<string, string>();
  /** Tracks any backend event observed for a locally submitting request, including invalid events. */
  private readonly observedRequestIds = new Set<string>();
  private requestSequence = 0;
  private readonly tracker: BackendRequestTracker;
  private connected = false;
  private activeMessageId: string | null = null;
  private blockedMessageId: string | null = null;
  private failedMessageId: string | null = null;
  private timeoutHandle: unknown | null = null;
  private recoveryPromise: Promise<void> | null = null;
  private readonly recoveryQueue: string[] = [];
  private readonly queuedRecoveryMessageIds = new Set<string>();
  private readonly recoveryInFlightMessageIds = new Set<string>();
  private disposed = false;
  private dispatching = false;
  private recoveryIncomplete = false;
  private outboxOwnerId: string | null = null;
  private outboxLoaded = false;
  private readonly options: CorrelatedMessageDeliveryOptions;

  constructor(options: CorrelatedMessageDeliveryOptions) {
    if (!isRequestIdCorrelation(options.capability)) {
      throw new Error("Correlated delivery requires protocol v1 and backend idempotency support");
    }
    if (!options.capability.statusQuery && !options.capability.eventResume) {
      throw new Error("Correlated delivery requires request status query or event resume support");
    }
    for (const [name, value] of Object.entries({
      maxPendingMessages: options.maxPendingMessages,
      maxHistoryMessages: options.maxHistoryMessages,
      maxTrackedRequests: options.maxTrackedRequests,
      maxSeenEventIds: options.maxSeenEventIds,
    })) {
      if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer`);
    }
    if (!Number.isFinite(options.replyTimeoutMs) || options.replyTimeoutMs <= 0) {
      throw new RangeError("replyTimeoutMs must be positive");
    }
    this.options = options;
    this.tracker = new BackendRequestTracker({
      maxTrackedRequests: options.maxTrackedRequests,
      maxSeenEventIds: options.maxSeenEventIds,
      onRequestUpdate: (request) => {
        const messageId = this.requestToMessage.get(request.requestId);
        const message = messageId ? this.find(messageId) : undefined;
        try { options.onRequestUpdate?.(request, message); }
        catch { this.reportFault({ code: "delivery.output-observer-failed", message: "助手回复观察器发生异常" }); }
        this.onRequestUpdate(request);
      },
      onUnsolicited: (event) => options.onUnsolicited?.(event),
      onNotificationAccepted: (id) => options.onNotificationAccepted?.(id),
      onProtocolFault: (fault) => this.reportFault(fault),
    });
  }

  bindOutboxOwner(coreDeviceId: string): void {
    if (this.disposed || !this.options.outbox) return;
    if (this.outboxOwnerId && this.outboxOwnerId !== coreDeviceId) {
      this.recoveryIncomplete = true;
      this.reportFault({ code: "delivery.outbox-owner-changed", message: "Core 配对身份发生变化；为防止跨账户发送，已暂停本地 Outbox" });
      this.emit();
      return;
    }
    if (this.outboxLoaded) return;
    try {
      this.options.outbox.bindOwner(coreDeviceId);
      this.outboxOwnerId = coreDeviceId;
      this.outboxLoaded = true;
      this.restoreOutbox();
      this.emit();
    } catch {
      this.recoveryIncomplete = true;
      this.reportFault({ code: "delivery.outbox-owner-bind-failed", message: "无法将本地 Outbox 绑定到当前 Core 设备身份；已暂停发送" });
      this.emit();
    }
  }

  enqueue(message: NewDeliveryMessage): string | null {
    this.assertActive();
    if (this.recoveryIncomplete) {
      this.reportFault({ code: "delivery.recovery-incomplete", message: "待恢复请求尚未完整装载，已暂停接收新请求" });
      return null;
    }
    if (message.source === "wake-notification") {
      this.reportFault({ code: "delivery.unsupported-intent", message: "严格 request-id 队列不接收唤醒通知；通知应走独立通知通道" });
      return null;
    }
    const text = message.text.trim();
    if (!text) return null;
    const pending = this.messages.filter((item) =>
      item.state === "queued" || item.state === "sending" || item.state === "waiting-reply").length;
    if (pending >= this.options.maxPendingMessages) {
      this.reportFault({ code: "delivery.queue-full", message: "请求队列已满，本条消息未被接收" });
      return null;
    }
    let requestIdBase: string;
    try { requestIdBase = this.options.createRequestId(); }
    catch {
      this.reportFault({ code: "delivery.request-id-invalid", message: "无法生成安全 requestId；消息未进入队列" });
      return null;
    }
    if (!requestIdBase.trim() || !Number.isSafeInteger(this.requestSequence + 1)) {
      this.reportFault({ code: "delivery.request-id-invalid", message: "请求 ID 生成器返回空值，或本地请求序号已耗尽" });
      return null;
    }
    const requestId = `${requestIdBase}:${++this.requestSequence}`;
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(requestId)) {
      this.reportFault({ code: "delivery.request-id-invalid", message: "生成的 requestId 超出协议限制" });
      return null;
    }
    const record = Object.freeze({
      messageId: this.createMessageId(),
      requestId,
      source: message.source,
      ...("turnId" in message && message.turnId ? { turnId: message.turnId } : {}),
      ...("conversationId" in message && message.conversationId ? { conversationId: message.conversationId } : {}),
      text,
      state: "queued" as const,
      createdAt: this.options.now(),
    }) as DeliveryMessage;
    this.messages.push(record);
    if (!this.persistOutbox()) {
      this.messages.pop();
      return null;
    }
    this.emit();
    this.pump();
    return record.messageId;
  }

  /** Restore server-owned pending work after a page reload; never submit a new request ID. */
  restorePending(requests: readonly CorrelatedPendingRequest[]): void {
    this.assertActive();
    const unique = new Map<string, CorrelatedPendingRequest>();
    for (const request of requests) {
      if (!request || typeof request.requestId !== "string" || !request.requestId.trim()
        || typeof request.text !== "string" || !request.text.trim()
        || (request.conversationId !== undefined && !request.conversationId.trim())
        || (request.turnId !== undefined && !request.turnId.trim())
        || (request.sequenceNo !== undefined && (!Number.isSafeInteger(request.sequenceNo) || request.sequenceNo <= 0))) {
        this.recoveryIncomplete = true;
        this.reportFault({ code: "delivery.pending-recovery-invalid", message: "后台待恢复请求数据无效；为避免漏发，已暂停发送" });
        this.emit();
        return;
      }
      if (this.messages.some(item => item.requestId === request.requestId)) {
        if (!this.requestToMessage.has(request.requestId)) {
          this.recoveryIncomplete = true;
          this.reportFault({ code: "delivery.outbox-server-conflict", message: "本地 Outbox 与 Core 待恢复状态冲突；为避免重复执行，已暂停发送", requestId: request.requestId });
          this.emit();
          return;
        }
      } else if (!unique.has(request.requestId) && !this.requestToMessage.has(request.requestId)) {
        unique.set(request.requestId, request);
      }
    }
    // Uncertain records are retained for audit/status reconciliation, but they are
    // not queued transport work and must not consume the user's ability to send.
    const capacity = Math.max(0, this.options.maxTrackedRequests - this.requestToMessage.size);
    if (unique.size > capacity) {
      this.recoveryIncomplete = true;
      this.reportFault({
        code: "delivery.pending-recovery-capacity",
        message: `Core 有 ${unique.size} 条待恢复请求，本地安全容量为 ${capacity}；未部分恢复，已暂停后续发送`,
      });
      this.emit();
      return;
    }

    const previousBlockedMessageId = this.blockedMessageId;
    const restoredRequestIds: string[] = [];
    for (const request of unique.values()) {
      if (!this.tracker.registerRequest(request.requestId)) {
        // Roll back the whole restore batch. A partial snapshot must never be
        // mistaken for a complete FIFO backlog.
        for (const restoredRequestId of restoredRequestIds) {
          const restoredMessageId = this.requestToMessage.get(restoredRequestId);
          if (restoredMessageId) {
            const index = this.messages.findIndex(item => item.messageId === restoredMessageId);
            if (index >= 0) this.messages.splice(index, 1);
            this.requestToMessage.delete(restoredRequestId);
          }
          this.tracker.discardUnsubmittedRequest(restoredRequestId);
        }
        this.recoveryIncomplete = true;
        this.blockedMessageId = previousBlockedMessageId;
        this.reportFault({
          code: "delivery.pending-recovery-capacity",
          message: "请求关联器无法完整登记待恢复请求；已回滚整批恢复并暂停后续发送",
          requestId: request.requestId,
        });
        this.emit();
        return;
      }
      const messageId = this.createMessageId();
      const now = this.options.now();
      const record = Object.freeze({
        messageId,
        source: "user-text" as const,
        text: request.text,
        requestId: request.requestId,
        ...(request.conversationId ? { conversationId: request.conversationId } : {}),
        ...(request.turnId ? { turnId: request.turnId } : {}),
        state: "uncertain" as const,
        createdAt: now,
        attemptedAt: now,
        failure: {
          code: "delivery.page-reload-recovery",
          message: "页面重载后恢复到 Core 的 " + request.status + " 请求；正在查询原请求状态",
        },
      }) as DeliveryMessage;
      this.messages.push(record);
      this.requestToMessage.set(request.requestId, messageId);
      restoredRequestIds.push(request.requestId);
      if (!this.blockedMessageId) this.blockedMessageId = messageId;
    }
    if (!this.persistOutbox()) return;
    this.emit();
    if (this.connected && this.blockedMessageId) void this.recoverUncertain();
  }

  setConnectionState(connected: boolean): void {
    if (this.disposed) return;
    this.connected = connected;
    if (!connected && this.activeMessageId) {
      this.markUncertain("delivery.connection-lost", "请求发送后连接中断，等待 requestId 状态恢复");
      return;
    }
    this.emit();
    if (connected) {
      if (this.blockedMessageId) void this.recoverUncertain();
      // Reconnection status reconciliation is independent; do not wait for
      // the network query to finish before dispatching a fresh requestId.
      this.pump();
    }
  }

  skipFailed(messageId: string): boolean {
    if (this.disposed || this.failedMessageId !== messageId) return false;
    const failed = this.find(messageId);
    if (failed) this.replace(messageId, { ...failed, state: "skipped" } as DeliveryMessage);
    this.failedMessageId = this.messages.find((item) => item.state === "failed")?.messageId ?? null;
    this.blockedMessageId = this.messages.find((item) => item.state === "uncertain")?.messageId ?? null;
    this.pruneTerminalHistory();
    if (!this.persistOutbox()) return false;
    this.emit();
    if (this.blockedMessageId && this.connected) void this.recoverUncertain();
    else this.pump();
    return true;
  }

  /** Explicitly stop waiting for an indeterminate Core request; never cancels or retries it. */
  async abandonUncertain(messageId: string, reason: string | null = null): Promise<boolean> {
    if (this.disposed || this.blockedMessageId !== messageId || !this.connected
      || typeof this.options.abandonDelivery !== "function") return false;
    const message = this.find(messageId);
    if (!message?.requestId) return false;
    try {
      const event = await this.options.abandonDelivery(message.requestId, reason);
      if (this.disposed || this.blockedMessageId !== messageId) return false;
      if (!isBackendEvent(event) || event.type !== "request.delivery-abandoned"
        || event.requestId !== message.requestId) {
        this.reportFault({ code: "delivery.disposition-invalid", message: "Core 没有返回有效的交付处置记录", requestId: message.requestId });
        return false;
      }
      return this.handleBackendEvent(event);
    } catch (error) {
      this.reportFault({
        code: "delivery.disposition-failed",
        message: error instanceof Error ? error.message : "Core 交付处置失败；原请求仍保持不确定状态",
        requestId: message.requestId,
      });
      return false;
    }
  }

  /**
   * Reconcile every uncertain request independently. Each original requestId
   * is queried at most once per recovery pass; unresolved requests remain
   * uncertain and are retried only on a later explicit/reconnect recovery pass.
   */
  async recoverUncertain(): Promise<void> {
    if (this.disposed || !this.connected) return;
    for (const message of this.messages) {
      if (message.state !== "uncertain" || !message.requestId) continue;
      if (this.queuedRecoveryMessageIds.has(message.messageId)
        || this.recoveryInFlightMessageIds.has(message.messageId)) continue;
      this.recoveryQueue.push(message.messageId);
      this.queuedRecoveryMessageIds.add(message.messageId);
    }
    if (this.recoveryPromise) return this.recoveryPromise;

    const task = this.drainRecoveryQueue();
    this.recoveryPromise = task;
    try { await task; }
    finally {
      if (this.recoveryPromise === task) this.recoveryPromise = null;
      // A request may become uncertain while the previous query is in flight.
      // Drain it once without polling unresolved requests repeatedly.
      if (this.connected && this.recoveryQueue.length > 0) void this.recoverUncertain();
      this.pump();
    }
  }

  private async drainRecoveryQueue(): Promise<void> {
    while (!this.disposed && this.connected && this.recoveryQueue.length > 0) {
      const messageId = this.recoveryQueue.shift()!;
      this.queuedRecoveryMessageIds.delete(messageId);
      const message = this.find(messageId);
      const requestId = message?.requestId;
      if (!message || message.state !== "uncertain" || !requestId) continue;
      this.recoveryInFlightMessageIds.add(messageId);
      try {
        await this.performRecovery(requestId, messageId);
      } finally {
        this.recoveryInFlightMessageIds.delete(messageId);
      }
    }
  }

  private async performRecovery(requestId: string, messageId: string): Promise<void> {
    try {
      const events = await this.options.recoverRequest(requestId, this.tracker.getLastSeenStreamCursor());
      if (!Array.isArray(events)) {
        this.reportFault({ code: "delivery.recovery-invalid-result", message: "后台恢复接口未返回事件数组", requestId });
        return;
      }
      const current = this.find(messageId);
      if (this.disposed || !this.connected || current?.state !== "uncertain"
        || this.requestToMessage.get(requestId) !== messageId) return;

      for (const event of events) {
        if (!isBackendEvent(event)) {
          this.reportFault({ code: "delivery.recovery-invalid-event", message: "恢复结果包含无效后台事件", requestId });
          continue;
        }
        // Event-resume may return a shared ordered stream containing several
        // requestIds. The tracker advances its global cursor for unrelated
        // requests but never assigns their events to this request.
        this.handleBackendEvent(event);
        const latest = this.find(messageId);
        if (this.disposed || !this.connected || latest?.state !== "uncertain"
          || this.requestToMessage.get(requestId) !== messageId) break;
      }
      // No event, or only request.accepted/output deltas, deliberately leaves
      // this request uncertain. Other uncertain requestIds are still reconciled.
    } catch (error) {
      this.reportFault({
        code: "delivery.recovery-failed",
        message: error instanceof Error ? error.message : "请求状态恢复失败，仍保持不确定状态",
        requestId,
      });
    }
  }

  /** Plain, uncorrelated text is deliberately ignored in request-id mode. */
  handleBackendMessage(_text: string): void {
    if (this.disposed) return;
    this.reportFault({ code: "delivery.uncorrelated-message", message: "严格关联模式忽略了没有 requestId 的后台文本" });
  }

  handleBackendEvent(event: unknown): boolean {
    if (this.disposed) return false;
    // Remember that the backend spoke for this active request even if the event
    // is malformed. A later local "not accepted" result is then contradictory.
    if (typeof event === "object" && event !== null && "requestId" in event) {
      const requestId = (event as { readonly requestId?: unknown }).requestId;
      if (typeof requestId === "string" && this.requestToMessage.has(requestId)) {
        this.observedRequestIds.add(requestId);
      }
    }
    if (!isBackendEvent(event)) {
      this.reportFault({ code: "delivery.invalid-event", message: "后台事件不符合协议 v1" });
      return false;
    }
    const result = this.tracker.handleEvent(event);
    if (result === "terminal-request") {
      this.reportFault({ code: "delivery.late-event", message: "忽略了已结束请求的迟到事件" });
    }
    return result === "applied" || result === "duplicate";
  }

  getSnapshot(): MessageDeliverySnapshot {
    return Object.freeze({
      connected: this.connected,
      queuedCount: this.messages.filter((item) => item.state === "queued").length,
      activeMessageId: this.activeMessageId,
      blockedByUncertainMessageId: this.blockedMessageId,
      blockedByFailedMessageId: this.failedMessageId,
      recoveryIncomplete: this.recoveryIncomplete,
      messages: Object.freeze(this.messages.map((item) => Object.freeze({ ...item }))),
    });
  }

  subscribe(listener: (snapshot: MessageDeliverySnapshot) => void): () => void {
    if (this.disposed) return () => undefined;
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelTimeout();
    this.tracker.dispose();
    this.requestToMessage.clear();
    this.observedRequestIds.clear();
    this.messages.length = 0;
    this.listeners.clear();
    this.activeMessageId = null;
    this.blockedMessageId = null;
    this.failedMessageId = null;
    this.connected = false;
  }

  private pump(): void {
    if (this.disposed || this.dispatching || !this.connected || this.activeMessageId
      || this.failedMessageId || this.recoveryIncomplete) return;
    const queued = this.messages.find((item) => item.state === "queued");
    if (!queued || !("text" in queued)) return;

    const requestId = queued.requestId;
    if (!requestId || !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId)) {
      this.recoveryIncomplete = true;
      this.reportFault({ code: "delivery.outbox-request-id-missing", message: "持久化消息缺少有效 requestId；为避免重复发送，已暂停队列" });
      this.emit();
      return;
    }
    const request: Extract<BackendRequest, { type: "request.submit" }> = {
      type: "request.submit",
      protocolVersion: 1,
      requestId,
      kind: "user-message",
      text: queued.text,
      ...("conversationId" in queued && queued.conversationId ? { conversationId: queued.conversationId } : {}),
    };
    if (!this.tracker.registerRequest(requestId)) {
      this.reportFault({ code: "delivery.tracker-capacity", message: "请求关联器容量不足，消息仍保留在队列中", requestId });
      return;
    }

    this.requestToMessage.set(requestId, queued.messageId);
    this.activeMessageId = queued.messageId;
    this.replace(queued.messageId, { ...queued, requestId, state: "sending", attemptedAt: this.options.now() });
    if (!this.persistOutbox()) {
      this.activeMessageId = null;
      this.blockedMessageId = queued.messageId;
      this.replace(queued.messageId, { ...queued, requestId, state: "uncertain", failure: {
        code: "delivery.outbox-write-failed", message: "无法确认本地交付日志已持久化；未向 Core 提交本条消息。" } } as DeliveryMessage);
      this.recoveryIncomplete = true;
      this.emit();
      return;
    }
    this.emit();

    let accepted: boolean;
    this.dispatching = true;
    try {
      accepted = this.options.submit(request);
    } catch (error) {
      this.dispatching = false;
      this.markUncertain("delivery.submit-outcome-unknown",
        error instanceof Error ? error.message : "提交异常，后台是否接收无法确认");
      return;
    }
    this.dispatching = false;

    const current = this.find(queued.messageId);
    if (this.activeMessageId !== queued.messageId || !current
      || current.state === "completed" || current.state === "failed" || current.state === "uncertain") {
      if (this.activeMessageId === null) this.pump();
      return;
    }
    if (!accepted && (current.state !== "sending" || this.observedRequestIds.has(requestId))) {
      this.markUncertain("delivery.submit-outcome-conflict",
        "传输层返回未接受，但已观察到该 requestId 的后台事件；请求结果无法确认");
      return;
    }
    if (!accepted && current.state === "sending") {
      this.reportFault({ code: "delivery.not-accepted", message: "适配器明确未接受请求", requestId });
      this.replace(queued.messageId, { ...current, state: "failed",
        failure: { code: "delivery.not-accepted", message: "适配器明确未接受请求" } } as DeliveryMessage);
      this.activeMessageId = null;
      this.requestToMessage.delete(requestId);
      this.observedRequestIds.delete(requestId);
      // The local transport explicitly rejected submission; no backend request exists.
      this.tracker.discardUnsubmittedRequest(requestId);
      this.pruneTerminalHistory();
      this.persistOutbox();
      this.emit();
      this.pump();
      return;
    }

    this.replace(queued.messageId, { ...current, state: "waiting-reply",
      locallyAcceptedAt: this.options.now() } as DeliveryMessage);
    this.timeoutHandle = this.options.scheduler.schedule(() => {
      this.timeoutHandle = null;
      if (this.activeMessageId === queued.messageId) {
        this.markUncertain("delivery.reply-timeout", "等待 requestId 对应的后台终态超时");
      }
    }, this.options.replyTimeoutMs);
    this.emit();
  }

  private onRequestUpdate(request: TrackedBackendRequest): void {
    const messageId = this.requestToMessage.get(request.requestId);
    if (!messageId) return;
    const message = this.find(messageId);
    if (!message) return;

    if (request.status === "completed") {
      if (this.activeMessageId === messageId) this.cancelTimeout();
      this.replace(messageId, { ...message, state: "completed", completedAt: this.options.now(),
        failure: undefined } as DeliveryMessage);
      this.finishRequest(request.requestId, messageId);
    } else if (request.status === "abandoned") {
      if (this.activeMessageId === messageId) this.cancelTimeout();
      this.replace(messageId, { ...message, state: "abandoned", completedAt: this.options.now(),
        failure: { code: "delivery.abandoned", message: "已放弃等待；Core 原请求仍保留为不确定状态，未被取消或重新提交。" } } as DeliveryMessage);
      this.finishRequest(request.requestId, messageId);
    } else if (request.status === "failed") {
      if (this.activeMessageId === messageId) this.cancelTimeout();
      const failure = request.failure!;
      this.replace(messageId, { ...message, state: "failed",
        failure: { code: failure.code, message: failure.message } } as DeliveryMessage);
      const failedActiveRequest = this.activeMessageId === messageId;
      if (failedActiveRequest) this.activeMessageId = null;
      if (this.blockedMessageId === messageId) this.blockedMessageId = null;
      this.requestToMessage.delete(request.requestId);
      this.observedRequestIds.delete(request.requestId);
      this.tracker.releaseRequest(request.requestId);
      // A late failure for an older uncertain request is historical information,
      // not a reason to block a newer independent request already in progress.
      if (failedActiveRequest) this.failedMessageId = messageId;
      this.pruneTerminalHistory();
      this.persistOutbox();
    } else if (request.status === "accepted" || request.status === "awaiting-output") {
      // Acknowledgement/output progress is not a terminal resolution. In
      // particular, never clear an uncertainty block on accepted/partial data.
      if (message.state === "sending") {
        this.replace(messageId, { ...message, state: "waiting-reply",
          locallyAcceptedAt: message.locallyAcceptedAt ?? this.options.now() } as DeliveryMessage);
      } else if (message.state === "uncertain" && request.status === "accepted") {
        this.replace(messageId, { ...message, failure: {
          code: "delivery.request-still-accepted",
          message: "Core 已确认接收原请求，但尚未返回完成结果；新请求仍可使用独立 requestId 提交，不会重发原请求。",
        } } as DeliveryMessage);
      }
      this.persistOutbox();
    }
    this.emit();
  }

  private finishRequest(requestId: string, messageId: string): void {
    if (this.activeMessageId === messageId) this.activeMessageId = null;
    if (this.blockedMessageId === messageId) {
      this.blockedMessageId = this.messages.find((item) => item.state === "uncertain")?.messageId ?? null;
    }
    this.requestToMessage.delete(requestId);
    this.observedRequestIds.delete(requestId);
    this.tracker.releaseRequest(requestId);
    this.pruneTerminalHistory();
    if (!this.persistOutbox()) return;
    // Every uncertain request is queued independently when it becomes
    // uncertain or when the connection is restored. Do not immediately repeat
    // a status query merely because an older request reached a terminal state.
    // An older uncertain request is not a global FIFO lock.
    if (!this.dispatching) this.pump();
  }

  private pruneTerminalHistory(): void {
    const terminalIds = this.messages
      .filter((message) => message.state === "completed" || message.state === "failed"
        || message.state === "abandoned" || message.state === "skipped")
      .map((message) => message.messageId);
    const excess = terminalIds.length - this.options.maxHistoryMessages;
    if (excess <= 0) return;
    const expired = new Set(terminalIds.slice(0, excess));
    for (let index = this.messages.length - 1; index >= 0; index -= 1) {
      if (expired.has(this.messages[index].messageId)) this.messages.splice(index, 1);
    }
  }

  private markUncertain(code: string, message: string): void {
    this.cancelTimeout();
    const id = this.activeMessageId;
    if (!id) return;
    const active = this.find(id);
    if (!active) { this.activeMessageId = null; return; }
    this.replace(id, { ...active, state: "uncertain", failure: { code, message } } as DeliveryMessage);
    this.activeMessageId = null;
    if (!this.blockedMessageId) this.blockedMessageId = id;
    this.reportFault({ code, message });
    this.persistOutbox();
    this.emit();
    if (this.connected) void this.recoverUncertain();
    // Keep processing independent new requestIds while this old request remains unknown.
    this.pump();
  }

  private restoreOutbox(): void {
    if (!this.options.outbox) return;
    let loaded;
    try { loaded = this.options.outbox.load(); }
    catch {
      this.recoveryIncomplete = true;
      this.reportFault({ code: "delivery.outbox-unavailable", message: "浏览器本地 Outbox 无法读取；为避免重复执行，已暂停 Core 消息发送" });
      return;
    }
    if (loaded.status !== "ok") {
      this.recoveryIncomplete = true;
      this.reportFault({ code: "delivery.outbox-invalid", message: "浏览器本地 Outbox 格式无效；原记录未被覆盖，Core 消息发送已暂停" });
      return;
    }
    for (const stored of loaded.messages) {
      const record = stored.state === "sending" || stored.state === "waiting-reply"
        ? Object.freeze({ ...stored, state: "uncertain" as const, failure: {
            code: "delivery.outbox-recovery",
            message: "页面关闭前请求已进入提交阶段；正在查询原 requestId，绝不自动重新提交。",
          } }) as DeliveryMessage
        : Object.freeze({ ...stored }) as DeliveryMessage;
      this.messages.push(record);
      if (record.state === "uncertain") {
        const requestId = record.requestId;
        if (!requestId || !this.tracker.registerRequest(requestId)) {
          this.recoveryIncomplete = true;
          this.reportFault({ code: "delivery.outbox-recovery-capacity", message: "Outbox 不确定请求无法完整登记；已暂停发送", requestId });
          return;
        }
        this.requestToMessage.set(requestId, record.messageId);
        if (!this.blockedMessageId) this.blockedMessageId = record.messageId;
      } else if (record.state === "failed" && !this.failedMessageId) {
        this.failedMessageId = record.messageId;
      }
    }
    // Persist the normalization of in-flight records to uncertain before any
    // recovery query or new submission can occur.
    if (loaded.messages.length > 0 && !this.persistOutbox()) this.recoveryIncomplete = true;
  }

  private persistOutbox(): boolean {
    if (!this.options.outbox) return true;
    try {
      this.options.outbox.save(this.messages);
      return true;
    } catch {
      this.recoveryIncomplete = true;
      this.reportFault({ code: "delivery.outbox-write-failed", message: "浏览器无法持久化 Core 交付日志；后续发送已暂停" });
      return false;
    }
  }

  private createMessageId(): string {
    return globalThis.crypto?.randomUUID?.()
      ?? `message-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  private find(id: string): DeliveryMessage | undefined {
    return this.messages.find((item) => item.messageId === id);
  }

  private replace(id: string, value: DeliveryMessage): void {
    const index = this.messages.findIndex((item) => item.messageId === id);
    if (index >= 0) this.messages[index] = Object.freeze(value);
  }

  private cancelTimeout(): void {
    if (this.timeoutHandle === null) return;
    this.options.scheduler.cancel(this.timeoutHandle);
    this.timeoutHandle = null;
  }

  private emit(): void {
    if (this.disposed) return;
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      try { listener(snapshot); } catch { /* Observers cannot interrupt delivery. */ }
    }
  }

  private reportFault(fault: { code: string; message: string; requestId?: string }): void {
    try { this.options.onFault?.(fault); } catch { /* Diagnostics are isolated. */ }
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("CorrelatedMessageDeliveryManager 已销毁");
  }
}
