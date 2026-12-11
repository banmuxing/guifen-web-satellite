export type MicrophoneConstraints = MediaStreamConstraints;

/**
 * 浏览器麦克风会话：为终端内所有音频能力共享唯一 MediaStream。
 * acquire/release 使用引用计数；最后一个使用者释放时才停止物理音轨。
 */
export class BrowserMicrophoneSession {
  private stream: MediaStream | null = null;
  private pending: Promise<MediaStream> | null = null;
  private leases = 0;

  constructor(
    private readonly getUserMedia: (constraints: MicrophoneConstraints) => Promise<MediaStream> =
      (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    private readonly constraints: MicrophoneConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    },
  ) {}

  get activeUsers(): number {
    return this.leases;
  }

  get isActive(): boolean {
    return this.stream !== null && this.stream.getAudioTracks().some((track) => track.readyState !== "ended");
  }

  async acquire(): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia && this.getUserMedia === undefined) {
      throw new Error("当前浏览器不支持麦克风采集");
    }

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
