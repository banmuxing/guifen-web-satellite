import type { BackendAdapter, BackendAdapterCallbacks } from "../core/BackendAdapter";
import type {
  CapabilityEvent,
  CapabilityFault,
  CapabilitySnapshot,
  ObservableCapability,
} from "../core/CapabilityState";

export interface BackendAdapterFactoryOptions {
  deviceId: string;
  callbacks: BackendAdapterCallbacks;
}

export type BackendAdapterFactory = (options: BackendAdapterFactoryOptions) => BackendAdapter;

export interface ConversationConnectionState {
  paired: boolean;
  connected: boolean;
  sending: boolean;
}

/** Backend lifecycle state only; sending remains a separate delivery concern. */
export interface BackendConnectionObservation {
  readonly paired: boolean;
  readonly connected: boolean;
}

export interface ConversationControllerCallbacks extends BackendAdapterCallbacks {}

export class ConversationController
  implements ObservableCapability<BackendConnectionObservation>
{
  private backend: BackendAdapter | null = null;
  private abortController: AbortController | null = null;
  private started = false;
  private disposed = false;
  private fault: CapabilityFault | null = null;
  private readonly listeners = new Set<
    (event: CapabilityEvent<BackendConnectionObservation>) => void
  >();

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

  getSnapshot(): CapabilitySnapshot<BackendConnectionObservation> {
    return {
      state: this.getConnectionState(),
      fault: this.fault,
    };
  }

  subscribeEvents(
    listener: (event: CapabilityEvent<BackendConnectionObservation>) => void,
  ): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  connect(deviceId: string): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.abortController = new AbortController();

    try {
      this.backend = this.createBackendAdapter({
        deviceId,
        callbacks: {
          onMessage: (text) => {
            if (!this.disposed) this.callbacks.onMessage(text);
          },
          onPairingCode: (code, message) => {
            if (!this.disposed) this.callbacks.onPairingCode(code, message);
          },
          onPaired: (paired) => {
            if (this.disposed) return;
            this.updateConnectionState(() => {
              this.state.paired = paired;
            });
            this.callbacks.onPaired(paired);
          },
          onConnectionChange: (connected) => {
            if (this.disposed) return;
            this.updateConnectionState(() => {
              this.state.connected = connected;
              if (connected) this.state.paired = true;
              else if (this.state.paired) this.state.sending = false;
            });
            if (connected) this.clearFault();
            this.callbacks.onConnectionChange(connected);
          },
          onError: (error) => this.handleError(error),
        },
      });

      this.backend.connect(this.abortController.signal);
    } catch (error) {
      this.handleError(error);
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
    this.listeners.clear();
  }

  private getConnectionState(): BackendConnectionObservation {
    return {
      paired: this.state.paired,
      connected: this.state.connected,
    };
  }

  private updateConnectionState(update: () => void): void {
    const previousState = this.getConnectionState();
    update();
    const currentState = this.getConnectionState();

    if (
      previousState.paired === currentState.paired &&
      previousState.connected === currentState.connected
    ) {
      return;
    }

    this.emit({
      type: "state-changed",
      previousState,
      currentState,
    });
  }

  private handleError(error: unknown): void {
    if (this.disposed) return;

    this.updateConnectionState(() => {
      this.state.connected = false;
      this.state.sending = false;
    });

    const fault: CapabilityFault = {
      code: "backend.connection-failed",
      message: error instanceof Error ? error.message : String(error),
      recoverable: true,
    };

    if (
      this.fault?.code !== fault.code ||
      this.fault.message !== fault.message ||
      this.fault.recoverable !== fault.recoverable
    ) {
      this.fault = fault;
      this.emit({
        type: "fault-raised",
        currentState: this.getConnectionState(),
        fault,
      });
    }

    this.callbacks.onError(error);
  }

  private clearFault(): void {
    if (!this.fault || this.disposed) return;
    this.fault = null;
    this.emit({
      type: "fault-cleared",
      currentState: this.getConnectionState(),
    });
  }

  private emit(event: CapabilityEvent<BackendConnectionObservation>): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
