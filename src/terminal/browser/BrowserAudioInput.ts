import type {
  ListeningCapability,
  TerminalListeningCallbacks,
} from "../../core/TerminalCapabilities";

/** 浏览器麦克风采集实现：只采集音频，不做识别，也不上传音频。 */
export class BrowserAudioInput implements ListeningCapability {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private stopResolver: ((audio: Blob | null) => void) | null = null;
  private stopRejecter: ((error: unknown) => void) | null = null;

  constructor(private readonly callbacks: TerminalListeningCallbacks) {}

  get isRecording(): boolean {
    return this.recorder?.state === "recording";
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
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const mimeType = this.getSupportedMimeType();
      this.recorder = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);
      this.chunks = [];

      this.recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) this.chunks.push(event.data);
      };

      this.recorder.onerror = () => {
        const error = new Error("浏览器录音过程中发生错误");
        this.callbacks.onError(error);
        this.stopRejecter?.(error);
        this.stopResolver = null;
        this.stopRejecter = null;
        this.releaseStream();
        this.recorder = null;
        this.callbacks.onRecording(false);
        this.callbacks.onStatus("录音失败");
      };

      this.recorder.onstop = () => {
        const type = this.recorder?.mimeType || "audio/webm";
        const audio = this.chunks.length
          ? new Blob(this.chunks, { type })
          : null;

        this.chunks = [];
        this.releaseStream();
        this.recorder = null;
        this.callbacks.onRecording(false);

        if (audio) {
          this.callbacks.onAudioCaptured(audio);
          this.callbacks.onStatus("录音采集完成，音频已交给终端");
        } else {
          this.callbacks.onStatus("没有采集到有效音频");
        }

        this.stopResolver?.(audio);
        this.stopResolver = null;
        this.stopRejecter = null;
      };

      this.recorder.start(250);
      this.callbacks.onRecording(true);
      this.callbacks.onStatus("正在聆听……");
    } catch (error) {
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
        this.releaseStream();
        this.recorder = null;
        this.callbacks.onRecording(false);
        this.callbacks.onError(error);
        reject(error);
      }
    });
  }

  async dispose(): Promise<void> {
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

  private releaseStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
