export interface BackendAdapterCallbacks {
  /**
   * Deliver one complete assistant response turn.
   * Adapters that receive streamed or multi-part output must assemble it before calling this
   * callback; partial chunks must never complete a queued user message.
   */
  onMessage(text: string): void;
  onPairingCode(code: string | null, message: string): void;
  onPaired(paired: boolean): void;
  onConnectionChange(connected: boolean): void;
  onError(error: unknown): void;
}

/**
 * 桂芬儿终端与后台中枢之间的统一通信契约。
 * 终端业务层只依赖这个接口，不直接依赖 Nestor SDK。
 */
export interface BackendAdapter {
  /** Start the event-driven connection lifecycle; aborting signal stops it. */
  connect(signal: AbortSignal): void;
  /** Queue text for delivery. true means locally accepted, not remotely acknowledged. */
  sendText(text: string): boolean;
  /** Queue a wake-only event. true means locally accepted by the adapter. */
  notifyWakeWithoutCommand(): boolean;
}
