import type { CorrelatedBackendAdapter, CorrelatedPendingRequest } from "../core/CorrelatedBackendAdapter.ts";
import type { CorrelatedMessageDeliveryOptions } from "./CorrelatedMessageDeliveryManager.ts";
import { CorrelatedMessageDeliveryManager } from "./CorrelatedMessageDeliveryManager.ts";
import type { MessageDeliverySnapshot, UserTurn } from "./SpeechTurnContracts.ts";

export interface CorrelatedConversationCoordinatorOptions
  extends Omit<CorrelatedMessageDeliveryOptions, "capability" | "submit" | "recoverRequest"> {
  readonly adapter: CorrelatedBackendAdapter;
  readonly onHistory?: (messages: readonly import("../core/CorrelatedBackendAdapter.ts").CorrelatedConversationHistoryMessage[]) => void;
  readonly onConnectionChange?: (connected: boolean) => void;
  readonly onError?: (error: unknown) => void;
}

/**
 * Application-facing bridge for a genuinely correlated backend.
 * It is intentionally separate from the legacy ConversationDeliveryCoordinator.
 */
export class CorrelatedConversationCoordinator {
  private readonly adapter: CorrelatedBackendAdapter;
  private readonly manager: CorrelatedMessageDeliveryManager;
  private readonly options: CorrelatedConversationCoordinatorOptions;
  private abortController: AbortController | null = null;
  private started = false;
  private disposed = false;

  constructor(options: CorrelatedConversationCoordinatorOptions) {
    this.options = options;
    this.adapter = options.adapter;
    const managerOptions: Omit<CorrelatedMessageDeliveryOptions, "capability" | "submit" | "recoverRequest"> = {
      maxPendingMessages: options.maxPendingMessages,
      maxHistoryMessages: options.maxHistoryMessages,
      maxTrackedRequests: options.maxTrackedRequests,
      maxSeenEventIds: options.maxSeenEventIds,
      replyTimeoutMs: options.replyTimeoutMs,
      now: options.now,
      scheduler: options.scheduler,
      createRequestId: options.createRequestId,
      ...(options.outbox ? { outbox: options.outbox } : {}),
      onUnsolicited: options.onUnsolicited,
      onNotificationAccepted: options.onNotificationAccepted,
      onRequestUpdate: options.onRequestUpdate,
      onFault: options.onFault,
    };
    this.manager = new CorrelatedMessageDeliveryManager({
      ...managerOptions,
      capability: this.adapter.capability,
      submit: (request) => this.adapter.submit(request),
      recoverRequest: (requestId, afterStreamCursor) =>
        this.adapter.recoverRequest(requestId, afterStreamCursor),
      ...(this.adapter.abandonDelivery ? {
        abandonDelivery: (requestId, reason) => this.adapter.abandonDelivery!(requestId, reason),
      } : {}),
    });
  }

  connect(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.abortController = new AbortController();

    try {
      this.adapter.connect(this.abortController.signal, {
        onHistory: (messages) => {
          if (!this.disposed) {
            try { this.options.onHistory?.(messages); } catch { /* Observer isolation. */ }
          }
        },
        onEvent: (event) => {
          if (!this.disposed) this.manager.handleBackendEvent(event);
        },
        onDeviceIdentity: (coreDeviceId) => {
          if (!this.disposed) this.manager.bindOutboxOwner(coreDeviceId);
        },
        onPendingRequests: (requests: readonly CorrelatedPendingRequest[]) => {
          if (!this.disposed) this.manager.restorePending(requests);
        },
        onConnectionChange: (connected) => {
          if (this.disposed) return;
          this.manager.setConnectionState(connected);
          try { this.options.onConnectionChange?.(connected); } catch { /* Observer isolation. */ }
        },
        onError: (error) => {
          if (this.disposed) return;
          this.manager.setConnectionState(false);
          try { this.options.onError?.(error); } catch { /* Observer isolation. */ }
        },
      });
    } catch (error) {
      this.manager.setConnectionState(false);
      try { this.options.onError?.(error); } catch { /* Observer isolation. */ }
    }
  }

  enqueueUserText(text: string, conversationId?: string): string | null {
    if (this.disposed) return null;
    return this.manager.enqueue({ source: "user-text", text, ...(conversationId ? { conversationId } : {}) });
  }

  enqueueUserSpeech(turn: Pick<UserTurn, "turnId" | "text" | "state">, conversationId?: string): string | null {
    if (this.disposed || turn.state !== "finalized") return null;
    return this.manager.enqueue({ source: "user-speech", turnId: turn.turnId, text: turn.text, ...(conversationId ? { conversationId } : {}) });
  }

  /** Wake notifications bypass the user-request FIFO and have their own acknowledgement. */
  notifyWake(notificationId: string): boolean {
    if (this.disposed || !this.started) return false;
    try { return this.adapter.notifyWake(notificationId); }
    catch (error) {
      try { this.options.onError?.(error); } catch { /* Observer isolation. */ }
      return false;
    }
  }

  /** Explicit recovery hook for a host that wants to retry status/replay after an outage. */
  recoverUncertain(): Promise<void> {
    return this.manager.recoverUncertain();
  }

  skipFailed(messageId: string): boolean {
    return this.manager.skipFailed(messageId);
  }

  abandonUncertain(messageId: string, reason: string | null = null): Promise<boolean> {
    return this.manager.abandonUncertain(messageId, reason);
  }

  getSnapshot(): MessageDeliverySnapshot {
    return this.manager.getSnapshot();
  }

  subscribe(listener: (snapshot: MessageDeliverySnapshot) => void): () => void {
    return this.manager.subscribe(listener);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController?.abort();
    this.abortController = null;
    this.manager.dispose();
    this.adapter.dispose?.();
  }
}
