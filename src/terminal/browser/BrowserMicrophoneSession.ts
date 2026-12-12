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
  private pendingGeneration: number | null = null;
  private generation = 0;
  private readonly leases = new Map<MediaStream, number>();
  private readonly getUserMedia: (constraints: MicrophoneConstraints) => Promise<MediaStream>;
  private constraints: MicrophoneConstraints;
  private readonly listeners = new Set<(event: { reason: "track-ended" | "permission-denied" | "device-change"; message: string }) => void>();
  private readonly mediaDevices: Pick<MediaDevices, "addEventListener" | "removeEventListener"> | null;
  private readonly onDeviceChange = () => {
    this.emit({ reason: "device-change", message: "系统音频设备列表发生变化；当前输入不会自动切换，请重新尝试开启监听" });
  };
  private observedTrack: MediaStreamTrack | null = null;
  private readonly onTrackEnded = () => {
    if (!this.stream || this.observedTrack?.readyState !== "ended") return;
    this.emit({ reason: "track-ended", message: "麦克风音轨意外结束，可能是设备断开或系统权限发生变化" });
  };

  constructor(
    getUserMedia?: (constraints: MicrophoneConstraints) => Promise<MediaStream>,
    constraints: MicrophoneConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    },
    mediaDevices?: Pick<MediaDevices, "addEventListener" | "removeEventListener">,
  ) {
    this.getUserMedia = getUserMedia ?? ((requested) => navigator.mediaDevices.getUserMedia(requested));
    this.constraints = constraints;
    this.mediaDevices = mediaDevices ?? (typeof navigator !== "undefined" ? navigator.mediaDevices : null);
    this.mediaDevices?.addEventListener("devicechange", this.onDeviceChange);
  }

  subscribe(listener: (event: { reason: "track-ended" | "permission-denied" | "device-change"; message: string }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get activeUsers(): number {
    let total = 0;
    for (const count of this.leases.values()) total += count;
    return total;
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
    if (this.activeUsers !== 0 || this.pending) {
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
      this.leases.set(this.stream, (this.leases.get(this.stream) ?? 0) + 1);
      return this.stream;
    }

    let request = this.pending;
    let requestGeneration = this.pendingGeneration;
    if (!request) {
      requestGeneration = this.generation;
      const generation = requestGeneration;
      const created = this.getUserMedia(this.constraints)
        .then((stream) => {
          if (generation !== this.generation) {
            stream.getTracks().forEach((track) => track.stop());
            throw new Error("麦克风申请已取消");
          }
          this.stream = stream;
          this.observeAudioTrack(stream);
          return stream;
        })
        .finally(() => {
          // An older request must never clear a newer request created after dispose().
          if (this.pending === created) {
            this.pending = null;
            this.pendingGeneration = null;
          }
        });
      this.pending = created;
      this.pendingGeneration = generation;
      request = created;
    }

    let stream: MediaStream;
    try {
      stream = await request;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError" || (error instanceof Error && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError"))) {
        this.emit({ reason: "permission-denied", message: "麦克风权限被拒绝或已撤销，请检查浏览器的网站权限设置" });
      }
      throw error;
    }
    if (requestGeneration !== this.generation || this.stream !== stream
      || !stream.getAudioTracks().some((track) => track.readyState !== "ended")) {
      throw new Error("麦克风会话已释放");
    }
    this.leases.set(stream, (this.leases.get(stream) ?? 0) + 1);
    return stream;
  }

  release(stream: MediaStream | null = this.stream): void {
    if (!stream) return;
    const count = this.leases.get(stream) ?? 0;
    if (count === 0) return;

    if (count > 1) {
      this.leases.set(stream, count - 1);
      return;
    }

    this.leases.delete(stream);
    if (this.stream === stream) this.stopStream();
    else stream.getTracks().forEach((track) => track.stop());
  }

  /** 强制释放所有使用者，仅用于终端销毁或权限撤销。 */
  dispose(): void {
    this.generation += 1;
    this.mediaDevices?.removeEventListener("devicechange", this.onDeviceChange);
    this.pending = null;
    this.pendingGeneration = null;
    for (const stream of this.leases.keys()) {
      if (stream !== this.stream) stream.getTracks().forEach((track) => track.stop());
    }
    this.leases.clear();
    this.stopStream();
  }

  private observeAudioTrack(stream: MediaStream): void {
    const track = stream.getAudioTracks()[0] ?? null;
    if (this.observedTrack && typeof this.observedTrack.removeEventListener === "function") {
      this.observedTrack.removeEventListener("ended", this.onTrackEnded);
    }
    this.observedTrack = track;
    track?.addEventListener?.("ended", this.onTrackEnded);
  }

  private emit(event: { reason: "track-ended" | "permission-denied" | "device-change"; message: string }): void {
    for (const listener of this.listeners) listener(event);
  }

  private stopStream(): void {
    if (this.observedTrack && typeof this.observedTrack.removeEventListener === "function") {
      this.observedTrack.removeEventListener("ended", this.onTrackEnded);
    }
    this.observedTrack = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
