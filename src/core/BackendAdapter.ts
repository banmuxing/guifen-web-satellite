export interface BackendAdapterCallbacks {
  onMessage(text: string): void;
  onPairingCode(code: string | null, message: string): void;
  onPaired(paired: boolean): void;
  onConnectionChange(connected: boolean): void;
  onError(error: unknown): void;
  onBehavior?(behavior: unknown): void;
  onIdentify?(): void;
}

/**
 * 桂芬儿终端与后台中枢之间的统一通信契约。
 * 终端业务层只依赖这个接口，不直接依赖 Nestor SDK。
 */
export interface BackendAdapter {
  connect(signal: AbortSignal): void;
  sendText(text: string): boolean;
  /** Notify the hub that the wake word was heard without a following command. */
  notifyWakeWithoutCommand(): boolean;
}
