import type {
  DeliveryMessage,
  MessageDeliveryManager,
  MessageDeliveryManagerOptions,
  MessageDeliverySnapshot,
  UserTurn,
  UncertainMessageResolution,
} from "./SpeechTurnContracts.ts";
import { DefaultMessageDeliveryManager } from "./DefaultMessageDeliveryManager.ts";

export interface ConversationDeliveryTransport {
  sendText(text: string): boolean;
}

export interface ConversationDeliveryCoordinatorOptions
  extends Omit<MessageDeliveryManagerOptions, "send"> {
  readonly transport: ConversationDeliveryTransport;
}

/**
 * Application-facing boundary joining user text and finalized speech to the legacy FIFO.
 * Wake acknowledgements are intentionally excluded because Nestor 0.7.0 cannot
 * correlate unsolicited wake replies with user requests.
 */
export class ConversationDeliveryCoordinator {
  private readonly manager: MessageDeliveryManager;
  private readonly transport: ConversationDeliveryTransport;
  private disposed = false;

  constructor(options: ConversationDeliveryCoordinatorOptions) {
    this.transport = options.transport;
    this.manager = new DefaultMessageDeliveryManager({
      maxPendingMessages: options.maxPendingMessages,
      now: options.now,
      replyTimeoutMs: options.replyTimeoutMs,
      scheduler: options.scheduler,
      onFault: options.onFault,
      send: (message) => this.send(message),
    });
  }

  enqueueUserText(text: string): string | null {
    return this.manager.enqueue({ source: "user-text", text });
  }

  enqueueUserSpeech(turn: Pick<UserTurn, "turnId" | "text" | "state">): string | null {
    if (turn.state !== "finalized") return null;
    return this.manager.enqueue({ source: "user-speech", turnId: turn.turnId, text: turn.text });
  }

  setConnectionState(connected: boolean): void {
    this.manager.setConnectionState(connected);
  }

  handleBackendMessage(text: string): void {
    this.manager.handleBackendMessage(text);
  }

  handleBackendError(error: unknown): void {
    this.manager.handleBackendError(error);
  }

  resolveUncertain(messageId: string, resolution: UncertainMessageResolution): boolean {
    return this.manager.resolveUncertain(messageId, resolution);
  }

  retryFailed(messageId: string): boolean {
    return this.manager.retryFailed(messageId);
  }

  skipFailed(messageId: string): boolean {
    return this.manager.skipFailed(messageId);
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
    this.manager.dispose();
  }

  private send(message: DeliveryMessage): boolean {
    if (this.disposed) return false;
    if (message.source === "wake-notification") return false;
    return this.transport.sendText(message.text);
  }
}
