import type {
  DeliveryMessage,
  MessageDeliveryManager,
  MessageDeliveryManagerOptions,
  MessageDeliverySnapshot,
  NewDeliveryMessage,
  UncertainMessageResolution,
} from "./SpeechTurnContracts.ts";

const MAX_TERMINAL_HISTORY = 100;

function createMessageId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `message-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function isPending(state: DeliveryMessage["state"]): boolean {
  return state === "queued"
    || state === "sending"
    || state === "waiting-reply"
    || state === "uncertain";
}

/**
 * Conservative single-flight delivery for backends without request IDs.
 * It never retries an uncertain message automatically.
 */
export class DefaultMessageDeliveryManager implements MessageDeliveryManager {
  private readonly messages: DeliveryMessage[] = [];
  private readonly listeners = new Set<(snapshot: MessageDeliverySnapshot) => void>();
  private connected = false;
  private activeMessageId: string | null = null;
  private activeTimeoutHandle: unknown | null = null;
  private blockedByUncertainMessageId: string | null = null;
  private disposed = false;
  private dispatching = false;
  private readonly options: MessageDeliveryManagerOptions;

  constructor(options: MessageDeliveryManagerOptions) {
    if (!Number.isInteger(options.maxPendingMessages) || options.maxPendingMessages <= 0) {
      throw new RangeError("待发送消息队列容量必须是大于 0 的整数");
    }
    if (!Number.isFinite(options.replyTimeoutMs) || options.replyTimeoutMs <= 0) {
      throw new RangeError("后台回复等待超时必须是大于 0 的有限数值");
    }
    this.options = options;
  }

  enqueue(message: NewDeliveryMessage): string | null {
    this.assertActive();
    const text = message.text.trim();
    if (!text) return null;

    const pendingCount = this.messages.filter((entry) => isPending(entry.state)).length;
    if (pendingCount >= this.options.maxPendingMessages) {
      this.reportFault("delivery.queue-full", "待发送消息队列已达到容量上限；本条消息未被接收");
      return null;
    }

    const record: DeliveryMessage = Object.freeze({
      messageId: createMessageId(),
      source: message.source,
      ...(message.turnId ? { turnId: message.turnId } : {}),
      text,
      state: "queued",
      createdAt: this.options.now(),
    });
    this.messages.push(record);
    this.trimTerminalHistory();
    this.emit();
    this.pump();
    return record.messageId;
  }

  setConnectionState(connected: boolean): void {
    if (this.disposed) return;
    this.connected = connected;
    if (!connected && this.activeMessageId) {
      this.markActiveUncertain(
        "delivery.connection-lost",
        "消息发送后连接中断，无法确认后台是否已处理",
      );
      return;
    }
    this.emit();
    if (connected) this.pump();
  }

  handleBackendMessage(_text: string): void {
    if (this.disposed || !this.activeMessageId) return;
    const active = this.findMessage(this.activeMessageId);
    if (!active || (active.state !== "sending" && active.state !== "waiting-reply")) return;

    this.cancelActiveTimeout();
    this.replaceMessage(active.messageId, {
      ...active,
      state: "completed",
      completedAt: this.options.now(),
      failure: undefined,
    });
    this.activeMessageId = null;
    this.emit();
    if (!this.dispatching) this.pump();
  }

  handleBackendError(error: unknown): void {
    if (this.disposed) return;
    if (this.activeMessageId) {
      this.markActiveUncertain(
        "delivery.backend-error",
        error instanceof Error ? error.message : "后台发生错误，消息处理结果无法确认",
      );
      return;
    }
    this.reportFault(
      "delivery.backend-error-without-active-message",
      error instanceof Error ? error.message : "收到后台错误，但当前没有活动消息",
    );
  }

  resolveUncertain(messageId: string, resolution: UncertainMessageResolution): boolean {
    if (this.disposed || this.blockedByUncertainMessageId !== messageId) return false;
    const message = this.findMessage(messageId);
    if (!message || message.state !== "uncertain") return false;

    this.cancelActiveTimeout();
    this.blockedByUncertainMessageId = null;
    if (resolution === "confirmed-completed") {
      this.replaceMessage(messageId, {
        ...message,
        state: "completed",
        completedAt: this.options.now(),
        failure: undefined,
      });
    } else {
      // Retry is allowed only after explicit confirmation that the backend
      // did not accept/process the previous attempt.
      this.replaceMessage(messageId, {
        messageId: message.messageId,
        source: message.source,
        ...(message.turnId ? { turnId: message.turnId } : {}),
        text: message.text,
        state: "queued",
        createdAt: message.createdAt,
      });
    }

    this.emit();
    this.pump();
    return true;
  }

  getSnapshot(): MessageDeliverySnapshot {
    return Object.freeze({
      connected: this.connected,
      queuedCount: this.messages.filter((message) => message.state === "queued").length,
      activeMessageId: this.activeMessageId,
      blockedByUncertainMessageId: this.blockedByUncertainMessageId,
      messages: Object.freeze(this.messages.map((message) => Object.freeze({ ...message }))),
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
    this.cancelActiveTimeout();
    this.listeners.clear();
    this.messages.length = 0;
    this.activeMessageId = null;
    this.blockedByUncertainMessageId = null;
    this.connected = false;
  }

  private pump(): void {
    if (
      this.disposed
      || this.dispatching
      || !this.connected
      || this.activeMessageId !== null
      || this.blockedByUncertainMessageId !== null
    ) return;

    const queued = this.messages.find((message) => message.state === "queued");
    if (!queued) return;

    this.activeMessageId = queued.messageId;
    const sending: DeliveryMessage = Object.freeze({
      ...queued,
      state: "sending",
      attemptedAt: this.options.now(),
    });
    this.replaceMessage(queued.messageId, sending);
    this.emit();

    let accepted: boolean;
    this.dispatching = true;
    try {
      accepted = this.options.send(sending);
    } catch (error) {
      this.dispatching = false;
      this.markActiveUncertain(
        "delivery.send-outcome-unknown",
        error instanceof Error ? error.message : "发送调用发生异常，后台是否接受无法确认",
      );
      return;
    }
    this.dispatching = false;

    // The transport may synchronously report a final message or disconnect while
    // send() is on the stack. Never overwrite that more authoritative transition.
    const current = this.findMessage(queued.messageId);
    if (this.activeMessageId !== queued.messageId || current?.state !== "sending") {
      if (this.activeMessageId === null) this.pump();
      return;
    }

    if (!accepted) {
      this.replaceMessage(queued.messageId, {
        ...current,
        state: "failed",
        failure: {
          code: "delivery.not-accepted",
          message: "后台适配器未接受这条消息",
        },
      });
      this.activeMessageId = null;
      this.trimTerminalHistory();
      this.emit();
      this.pump();
      return;
    }

    this.replaceMessage(queued.messageId, {
      ...current,
      state: "waiting-reply",
      locallyAcceptedAt: this.options.now(),
    });
    this.activeTimeoutHandle = this.options.scheduler.schedule(
      () => {
        this.activeTimeoutHandle = null;
        if (this.activeMessageId === queued.messageId) {
          this.markActiveUncertain(
            "delivery.reply-timeout",
            "等待后台回复超时，无法确认这条消息是否已处理",
          );
        }
      },
      this.options.replyTimeoutMs,
    );
    this.emit();
  }

  private markActiveUncertain(code: string, message: string): void {
    this.cancelActiveTimeout();
    const activeId = this.activeMessageId;
    if (!activeId) return;
    const active = this.findMessage(activeId);
    if (!active) {
      this.activeMessageId = null;
      this.reportFault(code, message);
      return;
    }

    this.replaceMessage(activeId, {
      ...active,
      state: "uncertain",
      failure: { code, message },
    });
    this.activeMessageId = null;
    this.blockedByUncertainMessageId = activeId;
    this.emit();
    this.reportFault(code, message);
  }

  private cancelActiveTimeout(): void {
    if (this.activeTimeoutHandle === null) return;
    this.options.scheduler.cancel(this.activeTimeoutHandle);
    this.activeTimeoutHandle = null;
  }

  private findMessage(messageId: string): DeliveryMessage | undefined {
    return this.messages.find((message) => message.messageId === messageId);
  }

  private replaceMessage(messageId: string, replacement: DeliveryMessage): void {
    const index = this.messages.findIndex((message) => message.messageId === messageId);
    if (index >= 0) this.messages[index] = Object.freeze(replacement);
  }

  private trimTerminalHistory(): void {
    let terminalCount = this.messages.filter(
      (message) => message.state === "completed" || message.state === "failed",
    ).length;
    while (terminalCount > MAX_TERMINAL_HISTORY) {
      const index = this.messages.findIndex(
        (message) => message.state === "completed" || message.state === "failed",
      );
      if (index < 0) return;
      this.messages.splice(index, 1);
      terminalCount -= 1;
    }
  }

  private emit(): void {
    if (this.disposed) return;
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // A UI observer must not interrupt message dispatch.
      }
    }
  }

  private reportFault(code: string, message: string): void {
    try {
      this.options.onFault?.({ code, message });
    } catch {
      // Diagnostics are isolated from delivery state transitions.
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("MessageDeliveryManager 已销毁");
  }
}
