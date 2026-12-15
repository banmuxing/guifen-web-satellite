import type {
  BackendEvent,
  BackendRequest
} from "../../core/BackendProtocol.ts";
import type {
  CorrelatedBackendAdapter,
  CorrelatedBackendAdapterCallbacks
} from "../../core/CorrelatedBackendAdapter.ts";
import { CoreApiClient, CoreApiError, type CoreRequestStatus } from "../../core/CoreApiClient.ts";

const CORE_CAPABILITY = Object.freeze({
  mode: "request-id" as const,
  protocolVersion: 1 as const,
  idempotency: true as const,
  statusQuery: true,
  eventResume: false
});

function failureEvent(
  requestId: string,
  code: string,
  message: string,
  retryable = false
): BackendEvent {
  return {
    protocolVersion: 1,
    eventId: "core:" + requestId + ":failed:" + code,
    type: "request.failed",
    requestId,
    code,
    message,
    outcome: "not-executed",
    retryable
  };
}

function statusEvents(requestId: string, result: CoreRequestStatus): readonly BackendEvent[] {
  const { turn, assistantMessage } = result;
  if (turn.requestId !== requestId) {
    return [failureEvent(requestId, "CORE_REQUEST_ID_MISMATCH", "Core 返回的请求关联 ID 不匹配")];
  }
  if (turn.status === "completed") {
    const text = assistantMessage?.content ?? "";
    const events: BackendEvent[] = [];
    if (text.length > 0) {
      events.push({
        protocolVersion: 1,
        eventId: "core:" + requestId + ":output:0",
        type: "assistant.output.delta",
        requestId,
        sequence: 0,
        text
      });
    }
    events.push({
      protocolVersion: 1,
      eventId: "core:" + requestId + ":completed",
      type: "request.completed",
      requestId,
      finalSequence: text.length > 0 ? 0 : -1
    });
    return events;
  }
  if (turn.status === "failed") {
    return [failureEvent(
      requestId,
      turn.errorCode ?? "CORE_REQUEST_FAILED",
      "Core 已记录该请求未能完成"
    )];
  }
  // accepted/processing/indeterminate are not terminal. In particular,
  // indeterminate must never be converted into a safe-to-retry failure.
  return [];
}

function definitelyNotAccepted(error: CoreApiError): boolean {
  if (error.status === 401 || error.status === 403 || error.status === 404 ||
      error.status === 413 || error.status === 422 || error.status === 429) return true;
  return error.code === "IDENTITY_NOT_ACTIVE" ||
    error.code === "DIALOGUE_CONVERSATION_ARCHIVED" ||
    error.code === "DIALOGUE_INVALID_REQUEST_ID" ||
    error.code === "DIALOGUE_INVALID_MESSAGE_CONTENT" ||
    error.code === "DEVICE_WRITE_RATE_LIMITED";
}

export class CoreBackendAdapter implements CorrelatedBackendAdapter {
  readonly capability = CORE_CAPABILITY;
  private callbacks: CorrelatedBackendAdapterCallbacks | null = null;
  private signal: AbortSignal | null = null;
  private connected = false;
  private readonly api: CoreApiClient;
  private readonly conversationId: string;

  constructor(api: CoreApiClient, conversationId: string) {
    this.api = api;
    this.conversationId = conversationId;
  }

  connect(signal: AbortSignal, callbacks: CorrelatedBackendAdapterCallbacks): void {
    this.signal = signal;
    this.callbacks = callbacks;
    void this.refreshConnection();
  }

  async refreshConnection(): Promise<boolean> {
    if (this.signal?.aborted) return false;
    try {
      await this.api.me(this.signal ?? undefined);
      if (this.signal?.aborted) return false;
      this.connected = true;
      this.callbacks?.onConnectionChange(true);
      return true;
    } catch (error) {
      if (this.signal?.aborted) return false;
      this.connected = false;
      this.callbacks?.onConnectionChange(false);
      if (!(error instanceof CoreApiError && error.status === 401)) {
        this.callbacks?.onError(error);
      }
      return false;
    }
  }

  submit(request: Extract<BackendRequest, { type: "request.submit" }>): boolean {
    if (!this.connected || this.signal?.aborted) return false;
    void this.submitAsync(request);
    return true;
  }

  async recoverRequest(
    requestId: string,
    _afterStreamCursor: string | null
  ): Promise<readonly BackendEvent[]> {
    try {
      const status = await this.api.getRequestStatus(requestId, this.signal ?? undefined);
      return statusEvents(requestId, status);
    } catch (error) {
      if (error instanceof CoreApiError && error.status === 404) {
        return [failureEvent(
          requestId,
          "CORE_REQUEST_NOT_FOUND",
          "Core 没有记录这条请求；可以安全地重新发送",
          true
        )];
      }
      throw error;
    }
  }

  notifyWake(_notificationId: string): boolean {
    // Core 1.0 has no unsolicited wake-notification endpoint. Never fabricate one.
    return false;
  }

  private async submitAsync(
    request: Extract<BackendRequest, { type: "request.submit" }>
  ): Promise<void> {
    try {
      const result = await this.api.sendMessage(
        this.conversationId,
        request.requestId,
        request.text,
        this.signal ?? undefined
      );
      for (const event of statusEvents(request.requestId, result)) {
        this.callbacks?.onEvent(event);
      }
    } catch (error) {
      if (this.signal?.aborted) return;
      if (error instanceof CoreApiError && definitelyNotAccepted(error)) {
        this.callbacks?.onEvent(failureEvent(
          request.requestId,
          error.code,
          "Core 在接受消息前拒绝了该请求"
        ));
        if (error.status === 401) {
          this.connected = false;
          this.callbacks?.onConnectionChange(false);
        }
        return;
      }

      // A generic 5xx or a dropped HTTP response is ambiguous: query the
      // idempotency key first. Never blindly POST the same user turn again.
      try {
        const events = await this.recoverRequest(request.requestId, null);
        if (this.signal?.aborted) return;
        for (const event of events) this.callbacks?.onEvent(event);
      } catch (recoveryError) {
        if (this.signal?.aborted) return;
        this.connected = false;
        this.callbacks?.onConnectionChange(false);
        this.callbacks?.onError(recoveryError);
      }
    }
  }
}
