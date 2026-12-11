export type MicrophoneConstraints = MediaStreamConstraints;

export interface MicrophoneAudioProcessingOptions {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  sampleRate?: number;
}

export interface MicrophoneAudioProcessingDiagnostics {
  readyState: MediaStreamTrackState;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  sampleRate?: number;
  channelCount?: number;
}

/**
 * 浏览器麦克风会话：为终端内所有音频能力共享唯一 MediaStream。
 * acquire/release 使用引用计数；最后一个使用者释放时才停止物理音轨。
 */
export class BrowserMicrophoneSession {
  private stream: MediaStream | null = null;
  private pending: Promise<MediaStream> | null = null;
  private leases = 0;
  private readonly getUserMedia: (constraints: MicrophoneConstraints) => Promise<MediaStream>;
  private constraints: MicrophoneConstraints;

  constructor(
    getUserMedia?: (constraints: MicrophoneConstraints) => Promise<MediaStream>,
    constraints: MicrophoneConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    },
  ) {
    this.getUserMedia = getUserMedia ?? ((requested) => navigator.mediaDevices.getUserMedia(requested));
    this.constraints = constraints;
  }

  get activeUsers(): number {
    return this.leases;
  }

  get isActive(): boolean {
    return this.stream !== null && this.stream.getAudioTracks().some((track) => track.readyState !== "ended");
  }

  /** Read the browser-applied audio processing settings without exposing device identifiers. */
  getAudioTrackDiagnostics(): MicrophoneAudioProcessingDiagnostics | null {
    const track = this.stream?.getAudioTracks()[0];
    if (!track) return null;

    const settings = typeof track.getSettings === "function" ? track.getSettings() : {};
    return {
      readyState: track.readyState,
      echoCancellation: settings.echoCancellation,
      noiseSuppression: settings.noiseSuppression,
      autoGainControl: settings.autoGainControl,
      sampleRate: settings.sampleRate,
      channelCount: settings.channelCount,
    };
  }

  /** Change browser audio-processing constraints only while every lease is released. */
  setAudioProcessingOptions(options: MicrophoneAudioProcessingOptions): void {
    if (this.leases !== 0 || this.pending) {
      throw new Error("切换麦克风音频处理前，必须先释放当前音频流");
    }

    const currentAudio = typeof this.constraints.audio === "object" && this.constraints.audio !== null
      ? this.constraints.audio
      : {};
    this.constraints = {
      ...this.constraints,
      audio: {
        ...currentAudio,
        echoCancellation: options.echoCancellation,
        noiseSuppression: options.noiseSuppression,
        autoGainControl: options.autoGainControl,
        ...(options.sampleRate ? { sampleRate: options.sampleRate } : {}),
      },
    };
  }

  async acquire(): Promise<MediaStream> {
    if (this.stream && this.stream.getAudioTracks().some((track) => track.readyState !== "ended")) {
      this.leases += 1;
      return this.stream;
    }

    if (!this.pending) {
      this.pending = this.getUserMedia(this.constraints)
        .then((stream) => {
          this.stream = stream;
          return stream;
        })
        .finally(() => {
          this.pending = null;
        });
    }

    const stream = await this.pending;
    this.leases += 1;
    return stream;
  }

  release(): void {
    if (this.leases === 0) return;
    this.leases -= 1;

    if (this.leases === 0) {
      this.stopStream();
    }
  }

  /** 强制释放所有使用者，仅用于终端销毁或权限撤销。 */
  dispose(): void {
    this.leases = 0;
    this.stopStream();
  }

  private stopStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
