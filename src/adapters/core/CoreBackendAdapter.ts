import {
  CoreApiClient,
  CoreApiError,
  type CoreBackendCapabilities,
  type CoreConversation,
  type CoreMessageResult,
} from "../../core/CoreApiClient.ts";
import type {
  BackendCorrelationCapability,
  BackendEvent,
  BackendRequest,
} from "../../core/BackendProtocol.ts";
import type {
  CorrelatedBackendAdapter,
  CorrelatedBackendAdapterCallbacks,
} from "../../core/CorrelatedBackendAdapter.ts";

const CORE_CORRELATION_CAPABILITY: BackendCorrelationCapability = Object.freeze({
  mode: "request-id",
  protocolVersion: 1,
  idempotency: true,
  statusQuery: true,
  eventResume: false,
});

export interface CoreBackendRetryScheduler {
  schedule(task: () => void, delayMs: number): unknown;
  cancel(handle: unknown): void;
}

const DEFAULT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;
const defaultRetryScheduler: CoreBackendRetryScheduler = {
  schedule: (task, delayMs) => setTimeout(task, delayMs),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface CoreBackendAdapterOptions {
  /** Same-origin Satellite origin; Core remains behind the existing /core proxy. */
  readonly baseUrl: string;
  readonly client?: CoreApiClient;
  readonly onReady?: (details: { conversationId: string; capabilities: CoreBackendCapabilities }) => void;
  /** Persist the selected conversation at the terminal boundary, including lazy first-message creation. */
  readonly onConversationChange?: (conversationId: string) => void;
  /** Injectable so reconnect behavior can be tested without real-time sleeps. */
  readonly retryScheduler?: CoreBackendRetryScheduler;
  readonly retryDelaysMs?: readonly number[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Runtime validation: a TypeScript cast is not a protocol handshake. */
function assertCoreCapabilities(value: unknown): asserts value is CoreBackendCapabilities {
  if (!isRecord(value) || value.apiVersion !== 1
    || !isRecord(value.backendProtocol) || !isRecord(value.statusSemantics)) {
    throw new Error("CORE_CAPABILITIES_INVALID");
  }
  const protocol = value.backendProtocol;
  const semantics = value.statusSemantics;
  if (protocol.mode !== "request-id" || protocol.protocolVersion !== 1
    || protocol.idempotency !== true || protocol.statusQuery !== true
    || protocol.eventResume !== false
    || semantics.notFound !== "unknown" || semantics.indeterminate !== "unknown"
    || semantics.completedIncludesAssistantMessage !== true) {
    throw new Error("CORE_PROTOCOL_V1_UNSUPPORTED");
  }
}

function makeEventId(requestId: string, suffix: string): string {
  return `core:${requestId}:${suffix}`;
}

function resultToEvents(result: CoreMessageResult): BackendEvent[] {
  const { turn, assistantMessage } = result;
  if (result.deliveryDisposition?.action === "abandon_delivery") {
    return [{
      protocolVersion: 1,
      eventId: `core:${turn.requestId}:delivery-abandoned:${result.deliveryDisposition.id}`,
      type: "request.delivery-abandoned",
      requestId: turn.requestId,
      action: "abandon_delivery",
      reason: result.deliveryDisposition.reason,
      createdAt: result.deliveryDisposition.createdAt,
    }];
  }
  if (turn.status === "completed") {
    if (!assistantMessage || assistantMessage.role !== "assistant") {
      throw new Error("CORE_COMPLETED_WITHOUT_ASSISTANT_MESSAGE");
    }
    return [
      {
        protocolVersion: 1,
        eventId: makeEventId(turn.requestId, "output-0"),
        type: "assistant.output.delta",
        requestId: turn.requestId,
        sequence: 0,
        text: assistantMessage.content,
      },
      {
        protocolVersion: 1,
        eventId: makeEventId(turn.requestId, "completed"),
        type: "request.completed",
        requestId: turn.requestId,
        finalSequence: 0,
      },
    ];
  }
  if (turn.status === "failed") {
    return [{
      protocolVersion: 1,
      eventId: makeEventId(turn.requestId, "failed"),
      type: "request.failed",
      requestId: turn.requestId,
      code: turn.errorCode ?? "CORE_TURN_FAILED",
      message: "Core 已将本轮请求标记为失败。",
      // Core failed turns are only emitted when Cognition knows execution did not occur.
      // Retrying is deliberately disabled until Core exposes a same-request retry contract.
      outcome: "not-executed",
      retryable: false,
    }];
  }
  if (turn.status === "accepted" || turn.status === "processing") {
    return [{
      protocolVersion: 1,
      eventId: makeEventId(turn.requestId, "accepted"),
      type: "request.accepted",
      requestId: turn.requestId,
    }];
  }
  // indeterminate is deliberately not translated into success or failure.
  return [];
}

/**
 * Core adapter for the shared correlated-backend contract.
 *
 * It uses only Core's public same-origin HTTP API. Identity, scopes, memory,
 * model selection and execution policy remain exclusively in Core.
 */
export class CoreBackendAdapter implements CorrelatedBackendAdapter {
  readonly capability = CORE_CORRELATION_CAPABILITY;
  private readonly api: CoreApiClient;
  private readonly options: CoreBackendAdapterOptions;
  private callbacks: CorrelatedBackendAdapterCallbacks | null = null;
  private conversationId: string | null = null;
  private historyLoaded = false;
  private connected = false;
  private disposed = false;
  private generation = 0;
  private retryHandle: unknown | null = null;
  private retryAttempt = 0;
  private signal: AbortSignal | null = null;
  private readonly retryScheduler: CoreBackendRetryScheduler;
  private readonly retryDelaysMs: readonly number[];

  constructor(options: CoreBackendAdapterOptions) {
    this.options = options;
    this.api = options.client ?? new CoreApiClient(options.baseUrl);
    this.retryScheduler = options.retryScheduler ?? defaultRetryScheduler;
    this.retryDelaysMs = options.retryDelaysMs?.length ? options.retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
  }

  private setCurrentConversationId(conversationId: string): void {
    this.conversationId = conversationId;
    try {
      this.options.onConversationChange?.(conversationId);
    } catch {
      // A terminal persistence observer must never break message delivery.
    }
  }

  connect(signal: AbortSignal, callbacks: CorrelatedBackendAdapterCallbacks): void {
    if (this.disposed || signal.aborted || this.callbacks) return;
    this.callbacks = callbacks;
    this.signal = signal;
    const generation = ++this.generation;
    signal.addEventListener("abort", () => {
      if (generation !== this.generation) return;
      this.cancelRetry();
      this.connected = false;
      this.conversationId = null;
      this.callbacks?.onConnectionChange(false);
      this.callbacks = null;
      this.signal = null;
      this.generation += 1;
    }, { once: true });
    void this.initialize(generation);
  }

  async listConversations(): Promise<readonly CoreConversation[]> {
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    return (await this.api.listConversations(100)).conversations;
  }

  getCurrentConversationId(): string | null {
    return this.conversationId;
  }

  async createConversation(title: string | null = "新聊天"): Promise<CoreConversation> {
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    const result = await this.api.createConversation(title);
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    this.setCurrentConversationId(result.conversation.id);
    this.historyLoaded = true;
    return result.conversation;
  }

  async renameConversation(conversationId: string, title: string): Promise<CoreConversation> {
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    const result = await this.api.renameConversation(conversationId, title);
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    return result.conversation;
  }

  async selectConversation(conversationId: string): Promise<readonly import("../../core/CorrelatedBackendAdapter.ts").CorrelatedConversationHistoryMessage[]> {
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    const listed = await this.api.listConversations(100);
    const conversation = listed.conversations.find((item) => item.id === conversationId);
    if (!conversation) throw new CoreApiError(404, "DIALOGUE_RESOURCE_NOT_FOUND");
    if (conversation.status !== "active") throw new CoreApiError(409, "DIALOGUE_CONVERSATION_ARCHIVED");
    const history = await this.api.getMessages(conversationId, 100);
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    this.setCurrentConversationId(conversationId);
    this.historyLoaded = true;
    return history.messages.map((message) => ({
      id: message.id,
      conversationId: message.conversationId,
      turnId: message.turnId,
      sequenceNo: message.sequenceNo,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    }));
  }
  submit(request: Extract<BackendRequest, { type: "request.submit" }>): boolean {
    if (this.disposed || !this.connected || !this.callbacks) return false;
    // A conversation is created only after the user explicitly submits the first
    // message. Pairing and read-only connection checks must not create empty records.
    void this.submitMessage(request, this.generation);
    return true;
  }

  private async submitMessage(
    request: Extract<BackendRequest, { type: "request.submit" }>,
    generation: number,
  ): Promise<void> {
    let conversationId = request.conversationId ?? this.conversationId;
    if (!conversationId) {
      try {
        const created = await this.api.createConversation("桂芬儿");
        if (!this.isCurrent(generation)) return;
        conversationId = created.conversation.id;
        if (!conversationId) throw new Error("CORE_CONVERSATION_CREATE_FAILED");
        if (!request.conversationId && !this.conversationId) this.setCurrentConversationId(conversationId);
      } catch (error) {
        if (!this.isCurrent(generation)) return;
        // The user message has not been posted yet. Even if the conversation
        // creation response was lost, this requestId is definitely not executed.
        const code = error instanceof CoreApiError ? error.code : "CORE_CONVERSATION_CREATE_FAILED";
        this.emitFailure(request.requestId, code, "创建对话会话失败；本条消息尚未提交给 Core。", "not-executed");
        if (error instanceof CoreApiError && (error.status === 401 || error.status === 403)) {
          this.connected = false;
          this.callbacks?.onConnectionChange(false);
          this.reportError(error);
        } else if (this.isTransient(error)) {
          this.connected = false;
          this.callbacks?.onConnectionChange(false);
          this.reportError(error);
          this.scheduleRetry(generation);
        } else {
          this.reportError(error);
        }
        return;
      }
    }

    try {
      const result = await this.api.sendMessage(conversationId, request.requestId, request.text);
      if (!this.isCurrent(generation)) return;
      this.emitResult(result);
    } catch (error) {
      if (!this.isCurrent(generation)) return;
      if (error instanceof CoreApiError && error.status === 409
        && error.code === "IDENTITY_NOT_ACTIVE") {
        this.emitFailure(request.requestId, error.code, "Core 当前人格未激活，拒绝执行本轮请求。", "not-executed");
        return;
      }
      if (error instanceof CoreApiError && this.isDefiniteSubmissionRejection(error)) {
        this.emitFailure(
          request.requestId,
          error.code,
          this.submissionRejectionMessage(error),
          "not-executed",
        );
        if (error.status === 401 || error.status === 403) {
          this.connected = false;
          this.callbacks?.onConnectionChange(false);
          this.reportError(error);
        }
        return;
      }
      // Transport/5xx failures do not prove that Core rejected the request.
      // Keep the adapter query-capable: the correlated manager will query this
      // original requestId on timeout and keep the FIFO blocked if still unknown.
      if (error instanceof CoreApiError && (error.status === 401 || error.status === 403)) {
        this.connected = false;
        this.callbacks?.onConnectionChange(false);
        this.reportError(error);
        return;
      }
      if (this.isTransient(error)) {
        this.connected = false;
        this.callbacks?.onConnectionChange(false);
        this.reportError(error);
        this.scheduleRetry(generation);
        return;
      }
      this.reportError(error);
    }
  }

  async recoverRequest(requestId: string, _afterStreamCursor: string | null): Promise<readonly BackendEvent[]> {
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    try {
      const result = await this.api.getRequest(requestId);
      // Recovery is strictly read-only: querying status must never submit or
      // resume a request. An accepted turn remains non-terminal and keeps the
      // FIFO blocked until a separate, explicitly authorized resume flow exists.
      return resultToEvents(result);
    } catch (error) {
      // Core explicitly defines 404/not-found as unknown, never as "not sent".
      if (error instanceof CoreApiError && error.status === 404
        && error.code === "DIALOGUE_RESOURCE_NOT_FOUND") return [];
      throw error;
    }
  }

  async abandonDelivery(requestId: string, reason: string | null): Promise<BackendEvent> {
    if (this.disposed || !this.connected) throw new Error("CORE_BACKEND_NOT_CONNECTED");
    const result = await this.api.abandonDelivery(requestId, reason);
    const disposition = result.deliveryDisposition;
    if (!disposition || disposition.action !== "abandon_delivery") throw new Error("CORE_DISPOSITION_RESPONSE_INVALID");
    return {
      protocolVersion: 1,
      eventId: `core:${requestId}:delivery-abandoned:${disposition.id}`,
      type: "request.delivery-abandoned",
      requestId,
      action: disposition.action,
      reason: disposition.reason,
      createdAt: disposition.createdAt,
    };
  }

  notifyWake(_notificationId: string): boolean {
    // Core v1 does not declare a wake-notification channel. Do not fabricate a
    // user message or smuggle a wake event into the dialogue API.
    return false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelRetry();
    this.connected = false;
    this.conversationId = null;
    this.callbacks = null;
    this.signal = null;
    this.generation += 1;
  }

  private async initialize(generation: number): Promise<void> {
    try {
      const [me, rawCapabilities] = await Promise.all([
        this.api.getMe(),
        this.api.getCapabilities(),
      ]);
      if (!this.isCurrent(generation)) return;
      this.callbacks?.onDeviceIdentity?.(me.device.id);
      assertCoreCapabilities(rawCapabilities);
      if (!me.device.scopes.includes("dialogue:read")
        || !me.device.scopes.includes("dialogue:write")) {
        throw new CoreApiError(403, "DEVICE_SCOPE_REQUIRED");
      }

      const listed = await this.api.listConversations();
      if (!this.isCurrent(generation)) return;
      const conversation = listed.conversations.find((item) => item.status === "active") ?? null;
      // Read a fixed server snapshot in bounded pages. Core orders these by
      // immutable insertion sequence; updated_at is deliberately not a FIFO key.
      const pendingByRequestId = new Map<string, {
        requestId: string;
        conversationId: string;
        turnId: string;
        sequenceNo: number;
        text: string;
        status: "accepted" | "processing" | "indeterminate";
      }>();
      let pageCursor: { after?: number; snapshot?: number } | undefined;
      let snapshot: number | null | undefined;
      let recoveryComplete = false;
      for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
        const page = await this.api.listPendingTurns(100, pageCursor);
        if (!this.isCurrent(generation)) return;
        if (!page || !Array.isArray(page.turns)
          || !("snapshot" in page) || !("nextCursor" in page)
          || (page.snapshot !== null && (!Number.isSafeInteger(page.snapshot) || page.snapshot <= 0))
          || (page.nextCursor !== null && (!Number.isSafeInteger(page.nextCursor) || page.nextCursor <= 0))) {
          throw new Error("CORE_PENDING_RECOVERY_INVALID_PAGE");
        }
        if (pageIndex === 0) snapshot = page.snapshot;
        else if (page.snapshot !== snapshot) {
          throw new Error("CORE_PENDING_RECOVERY_SNAPSHOT_CHANGED");
        }
        for (const entry of page.turns) {
          const turn = entry?.turn;
          const userMessage = entry?.userMessage;
          if (!turn || typeof turn.id !== "string" || !turn.id.trim()
            || typeof turn.conversationId !== "string" || !turn.conversationId.trim()
            || typeof turn.requestId !== "string" || !turn.requestId.trim()
            || !["accepted", "processing", "indeterminate"].includes(turn.status)
            || !userMessage || userMessage.role !== "user"
            || userMessage.turnId !== turn.id
            || userMessage.conversationId !== turn.conversationId
            || !Number.isSafeInteger(userMessage.sequenceNo) || userMessage.sequenceNo <= 0
            || typeof userMessage.content !== "string" || !userMessage.content.trim()) {
            throw new Error("CORE_PENDING_RECOVERY_RECORD_INVALID");
          }
          const existing = pendingByRequestId.get(turn.requestId);
          if (existing && (existing.text !== userMessage.content || existing.status !== turn.status)) {
            throw new Error("CORE_PENDING_RECOVERY_DUPLICATE_CONFLICT");
          }
          if (!existing) {
            pendingByRequestId.set(turn.requestId, {
              requestId: turn.requestId,
              conversationId: turn.conversationId,
              turnId: turn.id,
              sequenceNo: userMessage.sequenceNo,
              text: userMessage.content,
              status: turn.status,
            });
          }
        }
        if (pendingByRequestId.size > 1_000) {
          throw new Error("CORE_PENDING_RECOVERY_LIMIT_EXCEEDED");
        }
        const nextCursor = page.nextCursor;
        if (nextCursor === null) {
          recoveryComplete = true;
          break;
        }
        if (!Number.isSafeInteger(nextCursor) || nextCursor <= (pageCursor?.after ?? 0)
          || !Number.isSafeInteger(snapshot) || snapshot === null || nextCursor > snapshot) {
          throw new Error("CORE_PENDING_RECOVERY_CURSOR_INVALID");
        }
        if (pageIndex === 9) throw new Error("CORE_PENDING_RECOVERY_LIMIT_EXCEEDED");
        pageCursor = { after: nextCursor, snapshot };
      }
      if (!recoveryComplete) throw new Error("CORE_PENDING_RECOVERY_INCOMPLETE");
      // The active chat is selected independently of pending work. Pending requests
      // keep their own conversationId and can be status-reconciled even if their
      // original conversation has since been archived.
      // Map insertion order preserves Core's immutable FIFO page order.
      if (!this.historyLoaded) {
        const history = conversation
          ? await this.api.getMessages(conversation.id, 100)
          : { messages: [] };
        if (!this.isCurrent(generation)) return;
        const safeHistory = history.messages
          .filter((message) => (message.role === "user" || message.role === "assistant")
            && typeof message.content === "string"
            && Number.isSafeInteger(message.sequenceNo))
          .map((message) => ({
            id: message.id,
            conversationId: message.conversationId,
            turnId: message.turnId,
            sequenceNo: message.sequenceNo,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt,
          }));
        try { this.callbacks?.onHistory?.(safeHistory); }
        catch { /* A history observer cannot break the transport session. */ }
        this.historyLoaded = true;
      }
      this.callbacks?.onPendingRequests?.([...pendingByRequestId.values()]);
      // A paired device may be connected before the user starts a conversation.
      // Keep conversationId null until submit() receives an explicit user message.
      // Do not overwrite a browser's saved selection before the host restores it.
      this.conversationId = conversation?.id ?? null;
      this.connected = true;
      this.retryAttempt = 0;
      this.cancelRetry();
      if (conversation) {
        try {
          this.options.onReady?.({ conversationId: conversation.id, capabilities: rawCapabilities });
        } catch { /* Diagnostics cannot break the adapter. */ }
      }
      this.callbacks?.onConnectionChange(true);
    } catch (error) {
      if (!this.isCurrent(generation)) return;
      this.connected = false;
      this.callbacks?.onConnectionChange(false);
      this.reportError(error);
      this.conversationId = null;
      if (this.isTransient(error)) {
        this.scheduleRetry(generation);
      } else {
        this.callbacks = null;
        this.signal = null;
        this.generation += 1;
      }
    }
  }

  private emitResult(result: CoreMessageResult): void {
    if (!this.connected || this.disposed) return;
    for (const event of resultToEvents(result)) this.callbacks?.onEvent(event);
  }

  private emitFailure(
    requestId: string,
    code: string,
    message: string,
    outcome: "not-executed" | "execution-failed",
  ): void {
    this.callbacks?.onEvent({
      protocolVersion: 1,
      eventId: makeEventId(requestId, "failed"),
      type: "request.failed",
      requestId,
      code,
      message,
      outcome,
      retryable: false,
    });
  }

  private isDefiniteSubmissionRejection(error: CoreApiError): boolean {
    if (error.status === 409) return error.code === "DIALOGUE_CONVERSATION_ARCHIVED";
    return [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(error.status);
  }

  private submissionRejectionMessage(error: CoreApiError): string {
    const reason = error.code === "DEVICE_AUTH_REQUIRED"
      ? "Core 设备凭据无效或已失效"
      : error.code === "DEVICE_SCOPE_REQUIRED"
        ? "当前设备缺少提交消息所需的权限"
        : error.code === "ORIGIN_NOT_ALLOWED"
          ? "请求来源不在 Core 允许的 Origin 范围内"
          : error.code === "DIALOGUE_RESOURCE_NOT_FOUND"
            ? "Core 找不到当前会话，本条消息没有提交"
            : error.code === "DEVICE_WRITE_RATE_LIMITED"
              ? "Core 写入频率限制已触发"
              : error.code === "DIALOGUE_CONVERSATION_ARCHIVED"
                ? "当前会话已归档，不能继续写入"
                : "Core 在执行前明确拒绝了本条请求";
    return `${reason}（${error.code}）；本条消息未执行。`;
  }

  private isTransient(error: unknown): boolean {
    return error instanceof CoreApiError && (error.status === 0 || error.status >= 500);
  }

  private scheduleRetry(generation: number): void {
    if (!this.isCurrent(generation) || !this.callbacks || this.signal?.aborted || this.retryHandle !== null) return;
    const index = Math.min(this.retryAttempt, this.retryDelaysMs.length - 1);
    const delayMs = this.retryDelaysMs[index];
    this.retryAttempt += 1;
    this.retryHandle = this.retryScheduler.schedule(() => {
      this.retryHandle = null;
      if (this.isCurrent(generation) && this.callbacks && !this.signal?.aborted) {
        void this.initialize(generation);
      }
    }, delayMs);
  }

  private cancelRetry(): void {
    if (this.retryHandle === null) return;
    this.retryScheduler.cancel(this.retryHandle);
    this.retryHandle = null;
  }

  private reportError(error: unknown): void {
    this.callbacks?.onError(error);
  }

  private isCurrent(generation: number): boolean {
    return !this.disposed && generation === this.generation;
  }
}
