import type {
  AudioInputCapability,
  AudioInputState,
  AudioInputStateChange,
  AudioInputDiagnostics,
  AudioInputLease,
  AudioInputProcessingOptions,
} from "../../core/AudioInputCapability.ts";
import type { AudioFrameSource } from "../../core/AudioFrameSource.ts";
import type { CapabilityEvent, CapabilityFault, CapabilitySnapshot, ObservableCapability } from "../../core/CapabilityState.ts";
import type { BrowserMicrophoneSession } from "./BrowserMicrophoneSession.ts";

/**
 * Browser adapter for the terminal-owned microphone session.
 * MediaStream stays private to this file and is never returned to core callers.
 */
export class BrowserAudioInputCapability implements AudioInputCapability, ObservableCapability<AudioInputState> {
  private readonly leases = new Set<AudioInputLease>();
  private disposed = false;
  private disposePromise: Promise<void> | null = null;
  private pendingAcquires = 0;
  private state: AudioInputStateChange = { state: "idle", recoverable: true };
  private readonly listeners = new Set<(change: AudioInputStateChange) => void>();
  private readonly eventListeners = new Set<(event: CapabilityEvent<AudioInputState>) => void>();
  private fault: CapabilityFault | null = null;
  private readonly unsubscribeMicrophone: () => void;
  private lossCleanup: Promise<void> = Promise.resolve();
  private readonly microphone: BrowserMicrophoneSession;
  private readonly createFrameSource: (stream: MediaStream) => AudioFrameSource;

  constructor(
    microphone: BrowserMicrophoneSession,
    createFrameSource: (stream: MediaStream) => AudioFrameSource,
  ) {
    this.microphone = microphone;
    this.createFrameSource = createFrameSource;
    this.unsubscribeMicrophone = microphone.subscribe((event) => {
      if (event.reason === "device-change") {
        this.publish({ ...this.state, reason: "device-change", message: event.message });
        return;
      }
      const change: AudioInputStateChange = event.reason === "permission-denied"
        ? { state: "permission-denied", reason: "permission-denied", recoverable: true, message: event.message }
        : { state: "device-lost", reason: "track-ended", recoverable: true, message: event.message };
      this.publish(change);
      if (event.reason === "track-ended") {
        // A new acquire must wait until every lease tied to the ended stream
        // has stopped its frame source and returned its reference-counted lease.
        this.lossCleanup = Promise.all([...this.leases].map((lease) => lease.release())).then(() => undefined);
      }
    });
  }

  getState(): AudioInputStateChange {
    return this.state;
  }

  /** Stable point-in-time view for new capability observers. */
  getSnapshot(): CapabilitySnapshot<AudioInputState> {
    return { state: this.state.state, fault: this.fault };
  }

  /** New event channel; the legacy subscribe() payload remains unchanged. */
  subscribeEvents(listener: (event: CapabilityEvent<AudioInputState>) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  subscribe(listener: (change: AudioInputStateChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish(change: AudioInputStateChange): void {
    const previousState = this.state.state;
    const previousFault = this.fault;
    const nextFault = this.toFault(change);
    this.state = change;
    this.fault = nextFault;

    if (previousState !== change.state) {
      this.emitEvent({ type: "state-changed", previousState, currentState: change.state });
    }
    if (nextFault && (!previousFault
      || previousFault.code !== nextFault.code
      || previousFault.message !== nextFault.message
      || previousFault.recoverable !== nextFault.recoverable)) {
      this.emitEvent({ type: "fault-raised", currentState: change.state, fault: nextFault });
    } else if (!nextFault && previousFault) {
      this.emitEvent({ type: "fault-cleared", currentState: change.state });
    }

    for (const listener of this.listeners) listener(change);
  }

  private toFault(change: AudioInputStateChange): CapabilityFault | null {
    if (change.state !== "device-lost" && change.state !== "permission-denied" && change.state !== "unavailable") {
      return null;
    }
    const reason = change.reason ?? "unknown";
    return {
      code: `microphone.${reason}`,
      message: change.message ?? "麦克风输入暂时不可用",
      recoverable: change.recoverable,
    };
  }

  private emitEvent(event: CapabilityEvent<AudioInputState>): void {
    for (const listener of this.eventListeners) listener(event);
  }

  private publishAcquireFailure(error: unknown): void {
    // A failed parallel request must not hide another live lease or a request
    // that may still succeed. Only the final failed request owns the state.
    if (this.disposed || this.leases.size > 0 || this.pendingAcquires !== 1) return;
    const name = error instanceof Error ? error.name : "";
    const change: AudioInputStateChange = name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError"
      ? { state: "permission-denied", reason: "permission-denied", recoverable: true, message: "麦克风权限不可用，请检查网站权限后重试" }
      : name === "NotFoundError"
        ? { state: "unavailable", reason: "device-not-found", recoverable: true, message: "没有找到可用的麦克风，请检查设备连接" }
        : name === "NotReadableError"
          ? { state: "unavailable", reason: "device-busy", recoverable: true, message: "麦克风无法读取，可能正被其他程序占用或系统音频服务异常" }
          : name === "OverconstrainedError" || name === "TypeError"
            ? { state: "unavailable", reason: "unsupported", recoverable: true, message: "当前浏览器或设备不支持所请求的麦克风配置" }
            : { state: "unavailable", reason: "unknown", recoverable: true, message: "麦克风暂时不可用，请检查设备和浏览器权限后重试" };
    this.publish(change);
  }

  async acquire(): Promise<AudioInputLease> {
    if (this.disposed) throw new Error("音频输入能力已释放");
    await this.lossCleanup;
    if (this.disposed) throw new Error("音频输入能力已释放");

    this.pendingAcquires += 1;
    if (this.leases.size === 0 && this.pendingAcquires === 1) {
      this.publish({ state: "requesting", recoverable: true });
    }

    try {
      let stream: MediaStream;
      try {
        stream = await this.microphone.acquire();
      } catch (error) {
        this.publishAcquireFailure(error);
        throw error;
      }

      // dispose() may run while getUserMedia is pending. Never create a frame
      // source or resurrect the capability after that asynchronous boundary.
      if (this.disposed) {
        this.microphone.release(stream);
        throw new Error("音频输入能力已释放");
      }

      let frames: AudioFrameSource;
      try {
        frames = this.createFrameSource(stream);
      } catch (error) {
        this.microphone.release(stream);
        this.publishAcquireFailure(error);
        throw error;
      }

      let releasePromise: Promise<void> | null = null;
      const lease: AudioInputLease = {
        frames,
        release: () => {
          if (releasePromise) return releasePromise;
          releasePromise = (async () => {
            try {
              await frames.stop();
            } finally {
              try {
                this.microphone.release(stream);
              } finally {
                this.leases.delete(lease);
                if (!this.disposed && this.leases.size === 0) {
                  if (this.pendingAcquires > 0) {
                    this.publish({ state: "requesting", recoverable: true });
                  } else if (this.state.state === "live") {
                    this.publish({ state: "idle", recoverable: true });
                  }
                }
              }
            }
          })();
          return releasePromise;
        },
      };
      this.leases.add(lease);
      this.publish({ state: "live", recoverable: true });
      return lease;
    } finally {
      this.pendingAcquires -= 1;
      // A final pending request may have failed after the last lease was
      // released. Do not leave a stale live state in that case.
      if (!this.disposed && this.pendingAcquires === 0 && this.leases.size === 0
        && this.state.state === "live") {
        this.publish({ state: "idle", recoverable: true });
      }
    }
  }

  getDiagnostics(): AudioInputDiagnostics | null {
    const actual = this.microphone.getAudioTrackDiagnostics();
    if (!actual) return null;
    return {
      state: actual.readyState === "live" ? "live" : "ended",
      echoCancellation: actual.echoCancellation,
      noiseSuppression: actual.noiseSuppression,
      autoGainControl: actual.autoGainControl,
      sampleRate: actual.sampleRate,
      channelCount: actual.channelCount,
    };
  }

  configureProcessing(options: AudioInputProcessingOptions): void {
    if (this.disposed) throw new Error("音频输入能力已释放");
    this.microphone.setAudioProcessingOptions(options);
  }

  dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise;
    this.disposed = true;
    this.unsubscribeMicrophone();
    this.disposePromise = Promise.resolve().then(async () => {
      await Promise.allSettled([...this.leases].map((lease) => lease.release()));
      this.publish({ state: "disposed", recoverable: false });
      this.listeners.clear();
      this.eventListeners.clear();
    });
    return this.disposePromise;
  }
}
