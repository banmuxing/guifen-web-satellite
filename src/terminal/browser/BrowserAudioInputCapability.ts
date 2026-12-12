import type {
  AudioInputCapability,
  AudioInputStateChange,
  AudioInputDiagnostics,
  AudioInputLease,
  AudioInputProcessingOptions,
} from "../../core/AudioInputCapability.ts";
import type { AudioFrameSource } from "../../core/AudioFrameSource.ts";
import type { BrowserMicrophoneSession } from "../../services/audio/BrowserMicrophoneSession";

/**
 * Browser adapter for the terminal-owned microphone session.
 * MediaStream stays private to this file and is never returned to core callers.
 */
export class BrowserAudioInputCapability implements AudioInputCapability {
  private readonly leases = new Set<AudioInputLease>();
  private disposed = false;
  private state: AudioInputStateChange = { state: "idle", recoverable: true };
  private readonly listeners = new Set<(change: AudioInputStateChange) => void>();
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

  subscribe(listener: (change: AudioInputStateChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish(change: AudioInputStateChange): void {
    this.state = change;
    for (const listener of this.listeners) listener(change);
  }

  async acquire(): Promise<AudioInputLease> {
    if (this.disposed) throw new Error("音频输入能力已释放");
    await this.lossCleanup;
    if (this.disposed) throw new Error("音频输入能力已释放");
    this.publish({ state: "requesting", recoverable: true });
    let stream: MediaStream;
    try {
      stream = await this.microphone.acquire();
    } catch (error) {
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
      throw error;
    }
    let frames: AudioFrameSource;
    try {
      frames = this.createFrameSource(stream);
    } catch (error) {
      this.microphone.release(stream);
      this.publish({ state: "unavailable", reason: "unknown", recoverable: true, message: "无法初始化麦克风音频输入" });
      throw error;
    }

    let released = false;
    const lease: AudioInputLease = {
      frames,
      release: async () => {
        if (released) return;
        released = true;
        this.leases.delete(lease);
        try {
          await frames.stop();
        } finally {
          this.microphone.release(stream);
        }
      },
    };
    this.leases.add(lease);
    this.publish({ state: "live", recoverable: true });
    return lease;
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

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeMicrophone();
    await Promise.all([...this.leases].map((lease) => lease.release()));
    this.publish({ state: "disposed", recoverable: false });
  }
}
