import type {
  AudioInputCapability,
  AudioInputDiagnostics,
  AudioInputLease,
  AudioInputProcessingOptions,
} from "../../core/AudioInputCapability.ts";
import type { AudioFrameSource } from "../../core/AudioFrameSource.ts";
import { BrowserMicrophoneSession } from "../../services/audio/BrowserMicrophoneSession";
import { BrowserAudioFrameSource } from "./BrowserAudioFrameSource";

/**
 * Browser adapter for the terminal-owned microphone session.
 * MediaStream stays private to this file and is never returned to core callers.
 */
export class BrowserAudioInputCapability implements AudioInputCapability {
  private readonly leases = new Set<AudioInputLease>();
  private disposed = false;
  private readonly microphone: BrowserMicrophoneSession;
  private readonly createFrameSource: (stream: MediaStream) => AudioFrameSource;

  constructor(
    microphone: BrowserMicrophoneSession,
    createFrameSource: (stream: MediaStream) => AudioFrameSource = (stream) => new BrowserAudioFrameSource(stream),
  ) {
    this.microphone = microphone;
    this.createFrameSource = createFrameSource;
  }

  async acquire(): Promise<AudioInputLease> {
    if (this.disposed) throw new Error("音频输入能力已释放");
    const stream = await this.microphone.acquire();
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
    await Promise.all([...this.leases].map((lease) => lease.release()));
  }
}
