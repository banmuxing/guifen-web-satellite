import type { BackendAdapter, BackendAdapterCallbacks } from "../core/BackendAdapter";

export interface BackendAdapterFactoryOptions {
  core: string;
  room: string;
  deviceId: string;
  callbacks: BackendAdapterCallbacks;
}

export type BackendAdapterFactory = (options: BackendAdapterFactoryOptions) => BackendAdapter;

export interface ConversationConnectionState {
  paired: boolean;
  connected: boolean;
  sending: boolean;
}

export interface ConversationControllerCallbacks extends BackendAdapterCallbacks {}

export class ConversationController {
  private backend: BackendAdapter | null = null;
  private abortController: AbortController | null = null;
  private started = false;
  private disposed = false;

  private readonly state: ConversationConnectionState;
  private readonly createBackendAdapter: BackendAdapterFactory;
  private readonly callbacks: ConversationControllerCallbacks;

  constructor(
    state: ConversationConnectionState,
    createBackendAdapter: BackendAdapterFactory,
    callbacks: ConversationControllerCallbacks,
  ) {
    this.state = state;
    this.createBackendAdapter = createBackendAdapter;
    this.callbacks = callbacks;
  }

  connect(core: string, room: string, deviceId: string): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.abortController = new AbortController();

    try {
      this.backend = this.createBackendAdapter({
        core,
        room,
        deviceId,
        callbacks: {
          onMessage: (text) => this.callbacks.onMessage(text),
          onPairingCode: (code, message) => this.callbacks.onPairingCode(code, message),
          onPaired: (paired) => {
            this.state.paired = paired;
            this.callbacks.onPaired(paired);
          },
          onConnectionChange: (connected) => {
            this.state.connected = connected;
            if (connected) this.state.paired = true;
            else if (this.state.paired) this.state.sending = false;
            this.callbacks.onConnectionChange(connected);
          },
          onError: (error) => {
            this.state.connected = false;
            this.state.sending = false;
            this.callbacks.onError(error);
          },
          onBehavior: (behavior) => this.callbacks.onBehavior?.(behavior),
          onIdentify: () => this.callbacks.onIdentify?.(),
        },
      });

      this.backend.connect(this.abortController.signal);
    } catch (error) {
      this.state.connected = false;
      this.state.sending = false;
      this.callbacks.onError(error);
    }
  }

  sendText(text: string): boolean {
    if (this.disposed || !this.backend) return false;
    return this.backend.sendText(text);
  }

  notifyWakeWithoutCommand(): boolean {
    if (this.disposed || !this.backend) return false;
    return this.backend.notifyWakeWithoutCommand();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController?.abort();
    this.abortController = null;
    this.backend = null;
  }
}
