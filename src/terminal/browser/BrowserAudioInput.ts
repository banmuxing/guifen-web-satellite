import type { BrowserMicrophoneSession } from "../../services/audio/BrowserMicrophoneSession";
import type {
  ListeningCapability,
  TerminalListeningCallbacks,
} from "../../core/TerminalCapabilities";

/** 浏览器音频输入实现：采集和回放均在本地完成，不上传音频。 */
export class BrowserAudioInput implements ListeningCapability {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private stopResolver: ((audio: Blob | null) => void) | null = null;
  private stopRejecter: ((error: unknown) => void) | null = null;
  private recordingStartedAt: number | null = null;
  private playback: HTMLAudioElement | null = null;
  private playbackUrl: string | null = null;

  constructor(
    private readonly callbacks: TerminalListeningCallbacks,
    private readonly microphoneSession: BrowserMicrophoneSession,
  ) {}

  get isRecording(): boolean {
    return this.recorder?.state === "recording";
  }

  get isPlaying(): boolean {
    return this.playback !== null && !this.playback.paused;
  }

  async startRecording(): Promise<void> {
    if (this.isRecording) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      const error = new Error("当前浏览器不支持麦克风录音");
      this.callbacks.onError(error);
      throw error;
    }

    if (!window.isSecureContext) {
      const error = new Error("麦克风需要通过 HTTPS 页面访问，请使用安全连接打开桂芬儿");
      this.callbacks.onError(error);
      throw error;
    }

    try {
      this.callbacks.onStatus("正在请求麦克风权限……");
      this.stream = await this.microphoneSession.acquire();

      const mimeType = this.getSupportedMimeType();
      this.recorder = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);
      this.chunks = [];

      this.recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) this.chunks.push(event.data);
      };

      this.recorder.onerror = () => {
        this.recordingStartedAt = null;
        const error = new Error("浏览器录音过程中发生错误");
        this.callbacks.onError(error);
        this.stopRejecter?.(error);
        this.stopResolver = null;
        this.stopRejecter = null;
        this.recordingStartedAt = null;
        this.releaseStream();
        this.recorder = null;
        this.callbacks.onRecording(false);
        this.callbacks.onStatus("录音失败");
      };

      this.recorder.onstop = () => {
        const durationMs = this.recordingStartedAt === null
          ? 0
          : Math.max(0, Math.round(performance.now() - this.recordingStartedAt));
        this.recordingStartedAt = null;
        const type = this.recorder?.mimeType || "audio/webm";
        const audio = this.chunks.length
          ? new Blob(this.chunks, { type })
          : null;

        this.chunks = [];
        this.releaseStream();
        this.recorder = null;
        this.callbacks.onRecording(false);

        if (audio) {
          this.callbacks.onAudioCaptured(audio, durationMs);
          this.callbacks.onStatus("录音采集完成，音频保存在当前页面");
        } else {
          this.callbacks.onStatus("没有采集到有效音频");
        }

        this.stopResolver?.(audio);
        this.stopResolver = null;
        this.stopRejecter = null;
      };

      this.recordingStartedAt = performance.now();
      this.recorder.start(250);
      this.callbacks.onRecording(true);
      this.callbacks.onStatus("正在聆听……");
    } catch (error) {
      this.recordingStartedAt = null;
      this.releaseStream();
      this.recorder = null;
      this.callbacks.onRecording(false);
      this.callbacks.onError(error);
      this.callbacks.onStatus(error instanceof Error ? error.message : "无法启动麦克风");
      throw error;
    }
  }

  stopRecording(): Promise<Blob | null> {
    if (!this.recorder || this.recorder.state !== "recording") {
      return Promise.resolve(null);
    }

    return new Promise<Blob | null>((resolve, reject) => {
      this.stopResolver = resolve;
      this.stopRejecter = reject;
      try {
        this.recorder?.stop();
      } catch (error) {
        this.stopResolver = null;
        this.stopRejecter = null;
        this.recordingStartedAt = null;
        this.releaseStream();
        this.recorder = null;
        this.callbacks.onRecording(false);
        this.callbacks.onError(error);
        reject(error);
      }
    });
  }

  async playRecording(audio: Blob): Promise<void> {
    if (!audio.size) {
      throw new Error("录音文件为空，无法播放");
    }

    this.stopPlayback();
    this.playbackUrl = URL.createObjectURL(audio);
    const player = new Audio(this.playbackUrl);
    this.playback = player;

    player.onended = () => {
      this.cleanupPlayback();
      this.callbacks.onStatus("录音回放完成");
    };
    player.onerror = () => {
      this.cleanupPlayback();
      const error = new Error("录音回放失败，浏览器无法解码该音频");
      this.callbacks.onError(error);
      this.callbacks.onStatus(error.message);
    };

    try {
      await player.play();
      this.callbacks.onPlayback(true);
      this.callbacks.onStatus("正在回放刚才采集的声音……");
    } catch (error) {
      this.cleanupPlayback();
      this.callbacks.onError(error);
      this.callbacks.onStatus(error instanceof Error ? error.message : "无法播放录音");
      throw error;
    }
  }

  stopPlayback(): void {
    if (this.playback) {
      this.playback.pause();
      this.playback.currentTime = 0;
    }
    this.cleanupPlayback();
  }

  async dispose(): Promise<void> {
    this.stopPlayback();
    if (this.isRecording) {
      await this.stopRecording();
    } else {
      this.releaseStream();
    }
  }

  private getSupportedMimeType(): string | undefined {
    return [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
    ].find((type) => MediaRecorder.isTypeSupported(type));
  }

  private cleanupPlayback(): void {
    if (this.playback) {
      this.playback.onended = null;
      this.playback.onerror = null;
      this.playback.pause();
      this.playback.src = "";
      this.playback = null;
    }
    if (this.playbackUrl) {
      URL.revokeObjectURL(this.playbackUrl);
      this.playbackUrl = null;
    }
    this.callbacks.onPlayback(false);
  }

  private releaseStream(): void {
    if (this.stream) {
      const stream = this.stream;
      this.stream = null;
      this.microphoneSession.release(stream);
    }
  }
}
