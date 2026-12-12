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
  private readonly microphone: BrowserMicrophoneSession;
  private readonly createFrameSource: (stream: MediaStream) => AudioFrameSource;

  constructor(
    microphone: BrowserMicrophoneSession,
    createFrameSource: (stream: MediaStream) => AudioFrameSource,
  ) {
    this.microphone = microphone;
    this.createFrameSource = createFrameSource;
    this.unsubscribeMicrophone = microphone.subscribe((event) => {
      const change: AudioInputStateChange = event.reason === "permission-denied"
        ? { state: "permission-denied", reason: "permission-denied", recoverable: true, message: event.message }
        : { state: "device-lost", reason: "track-ended", recoverable: true, message: event.message };
      this.publish(change);
      if (event.reason === "track-ended") {
        void Promise.all([...this.leases].map((lease) => lease.release()));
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
    this.publish({ state: "requesting", recoverable: true });
    let stream: MediaStream;
    try {
      stream = await this.microphone.acquire();
    } catch (error) {
      const denied = error instanceof Error && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError");
      this.publish(denied
        ? { state: "permission-denied", reason: "permission-denied", recoverable: true, message: "麦克风权限不可用，请检查网站权限后重试" }
        : { state: "unavailable", reason: "unknown", recoverable: true, message: error instanceof Error ? error.message : "麦克风不可用" });
      throw error;
    }
    let frames: AudioFrameSource;
    try {
      frames = this.createFrameSource(stream);
    } catch (error) {
      this.microphone.release();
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
          this.microphone.release();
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
