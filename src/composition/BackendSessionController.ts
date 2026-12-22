import { CoreApiError, type CoreApiClient, type CoreConversation } from "../core/CoreApiClient.ts";
import { CoreBackendAdapter } from "../adapters/core/CoreBackendAdapter.ts";
import type { BackendAdapter, BackendAdapterCallbacks } from "../core/BackendAdapter.ts";
import type { MessageDeliverySnapshot, UserTurn, UserTurnTimerScheduler } from "../interaction/SpeechTurnContracts.ts";
import { ConversationController } from "../interaction/ConversationController.ts";
import { ConversationDeliveryCoordinator } from "../interaction/ConversationDeliveryCoordinator.ts";
import { CorrelatedConversationCoordinator } from "../interaction/CorrelatedConversationCoordinator.ts";
import type { CorrelatedConversationHistoryMessage } from "../core/CorrelatedBackendAdapter.ts";
import type { CoreDeliveryOutboxStore } from "../interaction/CoreDeliveryOutbox.ts";

export type BackendMode = "nestor" | "core";

export interface BackendSessionState {
  paired: boolean;
  connected: boolean;
  sending: boolean;
}

export interface BackendSessionCallbacks {
  readonly onMessage: (text: string, conversationId?: string, turnId?: string) => void;
  readonly onHistory?: (messages: readonly CorrelatedConversationHistoryMessage[]) => void;
  readonly onConversationChange?: (conversationId: string) => void;
  readonly onPairingCode: (code: string | null, message: string) => void;
  readonly onPaired: (paired: boolean) => void;
  readonly onConnectionChange: (connected: boolean) => void;
  readonly onError: (error: unknown) => void;
  readonly onRequestFailed: (failure: { code: string; message: string }) => void;
  readonly onRequestAbandoned?: (message: string) => void;
}

export interface BackendSessionOptions {
  readonly mode: BackendMode;
  readonly state: BackendSessionState;
  readonly deviceId: string;
  readonly coreOrigin: string;
  readonly coreClient?: CoreApiClient;
  readonly coreOutbox?: CoreDeliveryOutboxStore;
  readonly nestorRoom: string;
  readonly createNestorAdapter: (options: {
    deviceId: string;
    callbacks: BackendAdapterCallbacks;
  }) => BackendAdapter;
  readonly scheduler: UserTurnTimerScheduler;
  readonly callbacks: BackendSessionCallbacks;
}

/**
 * One host-facing session API over two deliberately different transport models:
 * Nestor's legacy single-flight FIFO and Core's request-id correlated delivery.
 *
 * UI and audio code depend on this class, not on a vendor SDK or protocol.
 */
export class BackendSessionController {
  private readonly options: BackendSessionOptions;
  private legacyController: ConversationController | null = null;
  private legacyDelivery: ConversationDeliveryCoordinator | null = null;
  private correlatedDelivery: CorrelatedConversationCoordinator | null = null;
  private coreAdapter: CoreBackendAdapter | null = null;
  private disposed = false;
  private started = false;

  constructor(options: BackendSessionOptions) {
    this.options = options;
    if (options.mode === "nestor") this.createNestorSession();
    else this.createCoreSession();
  }

  connect(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    if (this.legacyController) this.legacyController.connect(this.options.deviceId);
    else this.correlatedDelivery?.connect();
  }

  enqueueUserText(text: string): string | null {
    if (this.disposed) return null;
    if (this.legacyDelivery) return this.legacyDelivery.enqueueUserText(text);
    return this.correlatedDelivery?.enqueueUserText(text, this.coreAdapter?.getCurrentConversationId() ?? undefined) ?? null;
  }

  enqueueUserSpeech(turn: Pick<UserTurn, "turnId" | "text" | "state">): string | null {
    if (this.disposed || turn.state !== "finalized") return null;
    if (this.legacyDelivery) return this.legacyDelivery.enqueueUserSpeech(turn);
    return this.correlatedDelivery?.enqueueUserSpeech(turn, this.coreAdapter?.getCurrentConversationId() ?? undefined) ?? null;
  }

  notifyWakeWithoutCommand(notificationId?: string): boolean {
    if (this.disposed || !this.started) return false;
    if (this.legacyController) return this.legacyController.notifyWakeWithoutCommand();
    return notificationId ? (this.correlatedDelivery?.notifyWake(notificationId) ?? false) : false;
  }

  getSnapshot(): MessageDeliverySnapshot {
    return this.legacyDelivery?.getSnapshot()
      ?? this.correlatedDelivery?.getSnapshot()
      ?? EMPTY_SNAPSHOT;
  }

  subscribe(listener: (snapshot: MessageDeliverySnapshot) => void): () => void {
    if (this.legacyDelivery) return this.legacyDelivery.subscribe(listener);
    if (this.correlatedDelivery) return this.correlatedDelivery.subscribe(listener);
    return () => undefined;
  }

  listConversations(): Promise<readonly CoreConversation[]> {
    if (!this.coreAdapter) return Promise.reject(new Error("CORE_CONVERSATIONS_UNAVAILABLE"));
    return this.coreAdapter.listConversations();
  }

  createConversation(title = "新聊天"): Promise<CoreConversation> {
    if (!this.coreAdapter) return Promise.reject(new Error("CORE_CONVERSATIONS_UNAVAILABLE"));
    return this.coreAdapter.createConversation(title);
  }

  selectConversation(conversationId: string) {
    if (!this.coreAdapter) return Promise.reject(new Error("CORE_CONVERSATIONS_UNAVAILABLE"));
    return this.coreAdapter.selectConversation(conversationId);
  }

  renameConversation(conversationId: string, title: string): Promise<CoreConversation> {
    if (!this.coreAdapter) return Promise.reject(new Error("CORE_CONVERSATIONS_UNAVAILABLE"));
    return this.coreAdapter.renameConversation(conversationId, title);
  }

  getCurrentConversationId(): string | null {
    return this.coreAdapter?.getCurrentConversationId() ?? null;
  }
  resolveUncertain(messageId: string, resolution: "confirmed-completed" | "confirmed-not-sent"): boolean {
    return this.legacyDelivery?.resolveUncertain(messageId, resolution) ?? false;
  }

  retryFailed(messageId: string): boolean {
    return this.legacyDelivery?.retryFailed(messageId) ?? false;
  }

  skipFailed(messageId: string): boolean {
    return this.legacyDelivery?.skipFailed(messageId)
      ?? this.correlatedDelivery?.skipFailed(messageId)
      ?? false;
  }

  recoverUncertain(): Promise<void> {
    return this.correlatedDelivery?.recoverUncertain() ?? Promise.resolve();
  }

  abandonUncertain(messageId: string, reason: string | null = null): Promise<boolean> {
    return this.correlatedDelivery?.abandonUncertain(messageId, reason) ?? Promise.resolve(false);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.legacyDelivery?.dispose();
    this.legacyController?.dispose();
    this.correlatedDelivery?.dispose();
    this.legacyDelivery = null;
    this.legacyController = null;
    this.correlatedDelivery = null;
  }

  private createNestorSession(): void {
    const createAdapter = (options: {
      deviceId: string;
      callbacks: BackendAdapterCallbacks;
    }): BackendAdapter => this.options.createNestorAdapter({
      deviceId: options.deviceId,
      callbacks: options.callbacks,
    });

    this.legacyController = new ConversationController(this.options.state, createAdapter, {
      onMessage: (text) => {
        this.legacyDelivery?.handleBackendMessage(text);
        this.options.callbacks.onMessage(text);
      },
      onPairingCode: (code, message) => this.options.callbacks.onPairingCode(code, message),
      onPaired: (paired) => {
        this.options.state.paired = paired;
        this.options.callbacks.onPaired(paired);
      },
      onConnectionChange: (connected) => {
        this.options.state.connected = connected;
        this.legacyDelivery?.setConnectionState(connected);
        this.options.callbacks.onConnectionChange(connected);
      },
      onError: (error) => {
        this.legacyDelivery?.setConnectionState(false);
        this.options.callbacks.onError(error);
      },
    });

    this.legacyDelivery = new ConversationDeliveryCoordinator({
      transport: { sendText: (text) => this.legacyController?.sendText(text) ?? false },
      maxPendingMessages: 8,
      now: () => Date.now(),
      replyTimeoutMs: 90_000,
      scheduler: this.options.scheduler,
      onFault: (fault) => this.options.callbacks.onRequestFailed(fault),
    });
  }

  private createCoreSession(): void {
    const adapter = new CoreBackendAdapter({
      baseUrl: this.options.coreOrigin,
      ...(this.options.coreClient ? { client: this.options.coreClient } : {}),
      onConversationChange: (conversationId) => this.options.callbacks.onConversationChange?.(conversationId),
    });
    this.coreAdapter = adapter;
    this.correlatedDelivery = new CorrelatedConversationCoordinator({
      adapter,
      // Keep recovery bounded, but allow a realistic backlog larger than the old eight-item UI queue.
      maxPendingMessages: 32,
      maxHistoryMessages: 100,
      maxTrackedRequests: 128,
      maxSeenEventIds: 512,
      replyTimeoutMs: 90_000,
      now: () => Date.now(),
      scheduler: this.options.scheduler,
      ...(this.options.coreOutbox ? { outbox: this.options.coreOutbox } : {}),
      createRequestId: () => {
        if (!globalThis.crypto?.randomUUID) throw new Error("SECURE_REQUEST_ID_UNAVAILABLE");
        return globalThis.crypto.randomUUID();
      },
      onHistory: (messages) => this.options.callbacks.onHistory?.(messages),
      onRequestUpdate: (request, message) => {
        if (request.status === "completed") {
          const text = request.outputs.map((output) => output.text).join("");
          if (text) this.options.callbacks.onMessage(text, message?.conversationId, message?.turnId);
        } else if (request.status === "abandoned") {
          this.options.callbacks.onRequestAbandoned?.("已记录放弃等待。原 Core 请求仍保持不确定状态，可能已经执行或仍在处理；后续消息可以继续。");
        } else if (request.status === "failed" && request.failure) {
          this.options.callbacks.onRequestFailed({
            code: request.failure.code,
            message: request.failure.message,
          });
        }
      },
      onConnectionChange: (connected) => {
        this.options.state.connected = connected;
        if (connected) {
          this.options.state.paired = true;
          this.options.callbacks.onPaired(true);
        }
        this.options.callbacks.onConnectionChange(connected);
      },
      onError: (error) => {
        if (error instanceof CoreApiError && error.status === 401) {
          this.options.state.paired = false;
          this.options.callbacks.onPaired(false);
          this.options.callbacks.onPairingCode(
            null,
            "Core 设备尚未配对或凭据已失效。请先在下方 Core 面板完成配对，然后刷新网页。",
          );
        }
        this.options.callbacks.onError(error);
      },
      onFault: (fault) => this.options.callbacks.onRequestFailed(fault),
    });
  }
}

const EMPTY_SNAPSHOT: MessageDeliverySnapshot = Object.freeze({
  connected: false,
  queuedCount: 0,
  activeMessageId: null,
  blockedByUncertainMessageId: null,
  blockedByFailedMessageId: null,
  messages: Object.freeze([]),
});
