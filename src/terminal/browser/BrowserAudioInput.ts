import type { BrowserMicrophoneSession } from "./BrowserMicrophoneSession.ts";
import type { AudioPayload } from "../../core/AudioPayload.ts";
import type {
  ListeningCapability,
  TerminalListeningCallbacks,
} from "../../core/TerminalCapabilities";

/** 浏览器音频输入实现：采集和回放均在本地完成，不上传音频。 */
export class BrowserAudioInput implements ListeningCapability {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private stopResolver: ((audio: AudioPayload | null) => void) | null = null;
  private stopRejecter: ((error: unknown) => void) | null = null;
  private recordingStartedAt: number | null = null;
  private recordingInterrupted = false;
  private recordingErrorReported = false;
  private recordingInterruptionMessage = "";
  private readonly unsubscribeMicrophone: () => void;
  private readonly callbacks: TerminalListeningCallbacks;
  private readonly microphoneSession: BrowserMicrophoneSession;
  private playback: HTMLAudioElement | null = null;
  private playbackUrl: string | null = null;
  private playbackGeneration = 0;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<AudioPayload | null> | null = null;
  private recorderFinalization: Promise<void> | null = null;
  private resolveRecorderFinalization: (() => void) | null = null;
  private disposed = false;

  constructor(
    callbacks: TerminalListeningCallbacks,
    microphoneSession: BrowserMicrophoneSession,
  ) {
    this.callbacks = callbacks;
    this.microphoneSession = microphoneSession;
    this.unsubscribeMicrophone = this.microphoneSession.subscribe((event) => {
      if (event.reason === "device-change") {
        if (this.isRecording) this.callbacks.onStatus(event.message);
        return;
      }
      if (event.reason === "track-ended" && this.stream) this.interruptRecording(event.message);
    });
  }

  get isRecording(): boolean {
    return this.recorder?.state === "recording";
  }

  get isPlaying(): boolean {
    return this.playback !== null && !this.playback.paused;
  }

  async startRecording(): Promise<void> {
    if (this.disposed) throw new Error("录音能力已释放");
    // A MediaRecorder may become inactive before its asynchronous stop event
    // releases the old stream and finalizes the captured Blob. Never let a new
    // recording overlap that cleanup window.
    if (this.stopPromise) {
      try {
        await this.stopPromise;
      } catch {
        // A failed previous recording is finalized before a fresh attempt.
      }
    }
    if (this.recorderFinalization) await this.recorderFinalization;
    if (this.disposed) throw new Error("录音能力已释放");
    if (this.isRecording) return;
    if (this.startPromise) return this.startPromise;

    const pending = this.startRecordingInternal();
    this.startPromise = pending;
    try {
      await pending;
    } finally {
      if (this.startPromise === pending) this.startPromise = null;
    }
  }

  private async startRecordingInternal(): Promise<void> {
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
      const stream = await this.microphoneSession.acquire();
      if (this.disposed) {
        this.microphoneSession.release(stream);
        throw new Error("录音启动期间终端已释放");
      }
      this.stream = stream;

      const mimeType = this.getSupportedMimeType();
      this.recorder = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);
      this.recorderFinalization = new Promise<void>((resolve) => {
        this.resolveRecorderFinalization = resolve;
      });
      const recorder = this.recorder;
      this.chunks = [];
      this.recordingInterrupted = false;
      this.recordingErrorReported = false;
      this.recordingInterruptionMessage = "";

      recorder.ondataavailable = (event: BlobEvent) => {
        if (this.recorder === recorder && event.data.size > 0) this.chunks.push(event.data);
      };

      recorder.onerror = () => {
        if (this.recorder !== recorder) return;
        this.recordingInterrupted = true;
        this.recordingInterruptionMessage = "浏览器录音过程中发生错误";
        this.recordingErrorReported = true;
        this.chunks = [];
        this.recordingStartedAt = null;
        const error = new Error(this.recordingInterruptionMessage);
        if (!this.disposed) {
          this.callbacks.onError(error);
          this.callbacks.onStatus("录音失败");
          this.callbacks.onRecording(false);
        }
        // The recorder's stop event owns final cleanup even when no manual
        // stop request exists. The finalization gate prevents early reacquire.
      };

      recorder.onstop = async () => {
        if (this.recorder !== recorder) {
          recorder.ondataavailable = null;
          recorder.onerror = null;
          recorder.onstop = null;
          return;
        }
        try {
          const durationMs = this.recordingStartedAt === null
            ? 0
            : Math.max(0, Math.round(performance.now() - this.recordingStartedAt));
          this.recordingStartedAt = null;
          const type = recorder.mimeType || "audio/webm";
          const capturedBlob = !this.disposed && !this.recordingInterrupted && this.chunks.length
            ? new Blob(this.chunks, { type })
            : null;
          const interrupted = this.recordingInterrupted;
          this.recordingInterrupted = false;

          this.chunks = [];
          this.releaseStream();
          if (this.recorder === recorder) this.recorder = null;
          recorder.ondataavailable = null;
          recorder.onerror = null;
          recorder.onstop = null;
          if (!this.disposed) this.callbacks.onRecording(false);

          if (interrupted) {
            const error = new Error(this.recordingInterruptionMessage || "麦克风输入中断，当前手动录音已丢弃；请检查设备或权限后重新录音");
            this.recordingInterruptionMessage = "";
            if (!this.disposed && !this.recordingErrorReported) {
              this.callbacks.onError(error);
              this.callbacks.onStatus(error.message);
            }
            this.stopRejecter?.(error);
          } else if (capturedBlob) {
            const audio: AudioPayload = {
              bytes: await capturedBlob.arrayBuffer(),
              mimeType: type,
              durationMs,
            };
            if (!this.disposed) {
              this.callbacks.onAudioCaptured(audio, durationMs);
              this.callbacks.onStatus("录音采集完成，音频保存在当前页面");
            }
            this.stopResolver?.(this.disposed ? null : audio);
          } else {
            if (!this.disposed) this.callbacks.onStatus("没有采集到有效音频");
            this.stopResolver?.(null);
          }

          this.recordingErrorReported = false;
          this.stopResolver = null;
          this.stopRejecter = null;
        } catch (error) {
          if (!this.disposed) {
            this.callbacks.onError(error);
            this.callbacks.onStatus("录音音频读取失败");
          }
          this.stopRejecter?.(error);
          this.stopResolver?.(null);
          this.stopResolver = null;
          this.stopRejecter = null;
        } finally {
          this.finishRecorderFinalization();
        }
      };

      this.recordingStartedAt = performance.now();
      this.recorder.start(250);
      if (!this.disposed) {
        this.callbacks.onRecording(true);
        this.callbacks.onStatus("正在聆听……");
      }
    } catch (error) {
      this.recordingStartedAt = null;
      this.releaseStream();
      this.recorder = null;
      this.finishRecorderFinalization();
      if (!this.disposed) {
        this.callbacks.onRecording(false);
        this.callbacks.onError(error);
        this.callbacks.onStatus(error instanceof Error ? error.message : "无法启动麦克风");
      }
      throw error;
    }
  }

  stopRecording(): Promise<AudioPayload | null> {
    if (this.stopPromise) return this.stopPromise;
    if (!this.recorder || this.recorder.state !== "recording") {
      return Promise.resolve(null);
    }

    let resolvePending!: (audio: AudioPayload | null) => void;
    let rejectPending!: (error: unknown) => void;
    const pending = new Promise<AudioPayload | null>((resolve, reject) => {
      resolvePending = resolve;
      rejectPending = reject;
    });
    let tracked!: Promise<AudioPayload | null>;
    tracked = pending.finally(() => {
      if (this.stopPromise === tracked) this.stopPromise = null;
    });
    this.stopPromise = tracked;
    this.stopResolver = resolvePending;
    this.stopRejecter = rejectPending;

    const recorder = this.recorder;
    try {
      recorder.stop();
    } catch (error) {
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
      this.stopResolver = null;
      this.stopRejecter = null;
      this.recordingStartedAt = null;
      this.chunks = [];
      this.recordingInterrupted = true;
      this.recordingErrorReported = true;
      this.releaseStream();
      if (this.recorder === recorder) this.recorder = null;
      this.finishRecorderFinalization();
      this.callbacks.onRecording(false);
      this.callbacks.onError(error);
      rejectPending(error);
    }

    return tracked;
  }

  async playRecording(audio: AudioPayload): Promise<void> {
    if (!audio.bytes.byteLength) {
      throw new Error("录音文件为空，无法播放");
    }

    this.stopPlayback();
    const generation = ++this.playbackGeneration;
    this.playbackUrl = URL.createObjectURL(new Blob([audio.bytes], { type: audio.mimeType }));
    const player = new Audio(this.playbackUrl);
    this.playback = player;

    player.onended = () => {
      if (this.playback !== player || this.playbackGeneration !== generation) return;
      this.cleanupPlayback(player, generation);
      this.callbacks.onStatus("录音回放完成");
    };
    player.onerror = () => {
      if (this.playback !== player || this.playbackGeneration !== generation) return;
      this.cleanupPlayback(player, generation);
      const error = new Error("录音回放失败，浏览器无法解码该音频");
      this.callbacks.onError(error);
      this.callbacks.onStatus(error.message);
    };

    try {
      await player.play();
      // stopPlayback/dispose may run while the browser's play() promise is pending.
      // A late resolution must never resurrect a playback that has already ended.
      if (this.playback !== player || this.playbackGeneration !== generation || this.disposed) return;
      this.callbacks.onPlayback(true);
      this.callbacks.onStatus("正在回放刚才采集的声音……");
    } catch (error) {
      if (this.playback !== player || this.playbackGeneration !== generation || this.disposed) return;
      this.cleanupPlayback(player, generation);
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
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeMicrophone();
    this.stopPlayback();

    // Do not wait for a browser permission prompt: the pending acquire will
    // observe disposed and release its lease if the user eventually responds.

    if (this.isRecording || this.stopPromise || this.recorderFinalization) {
      this.recordingInterrupted = true;
      this.recordingInterruptionMessage = "页面已关闭，当前录音已取消";
      this.chunks = [];
      try {
        if (this.isRecording) await this.stopRecording();
        else if (this.stopPromise) await this.stopPromise;
        else await this.recorderFinalization;
      } catch {
        // Disposal intentionally discards the recording.
      }
    } else {
      this.releaseStream();
    }
  }


  private interruptRecording(message: string): void {
    if (!this.stream) return;
    this.recordingInterrupted = true;
    this.chunks = [];
    const error = new Error(message || "麦克风输入已中断");
    this.recordingInterruptionMessage = error.message;
    this.callbacks.onStatus("麦克风已中断，手动录音已停止且不会提交不完整音频");
    // A stop event is already expected. Let its handler discard the chunks
    // and release the exact old stream before another recording can begin.
    if (this.stopPromise || this.recorderFinalization) {
      const recorder = this.recorder;
      if (recorder?.state === "recording") {
        try {
          recorder.stop();
        } catch {
          const failure = new Error(this.recordingInterruptionMessage || "麦克风中断后无法停止录音器");
          recorder.ondataavailable = null;
          recorder.onerror = null;
          recorder.onstop = null;
          if (!this.disposed && !this.recordingErrorReported) this.callbacks.onError(failure);
          this.recordingErrorReported = true;
          this.stopRejecter?.(failure);
          this.stopResolver = null;
          this.stopRejecter = null;
          this.recordingStartedAt = null;
          this.chunks = [];
          this.releaseStream();
          if (this.recorder === recorder) this.recorder = null;
          this.recordingInterrupted = false;
          this.finishRecorderFinalization();
          if (!this.disposed) this.callbacks.onRecording(false);
        }
      }
      return;
    }
    if (this.recorder && this.recorder.state === "recording") {
      try {
        this.recorder.stop();
        return;
      } catch {
        // Fall through to deterministic cleanup if the browser recorder cannot stop.
      }
    }
    this.callbacks.onError(error);
    this.stopRejecter?.(error);
    this.stopResolver = null;
    this.stopRejecter = null;
    this.recordingStartedAt = null;
    this.chunks = [];
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      this.recorder.onerror = null;
      this.recorder.onstop = null;
    }
    this.releaseStream();
    this.recorder = null;
    this.recordingInterrupted = false;
    this.finishRecorderFinalization();
    this.callbacks.onRecording(false);
  }

  private finishRecorderFinalization(): void {
    const resolve = this.resolveRecorderFinalization;
    this.resolveRecorderFinalization = null;
    this.recorderFinalization = null;
    resolve?.();
  }

  private getSupportedMimeType(): string | undefined {
    return [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
    ].find((type) => MediaRecorder.isTypeSupported(type));
  }

  private cleanupPlayback(expectedPlayer?: HTMLAudioElement, expectedGeneration?: number): void {
    if (expectedPlayer && (this.playback !== expectedPlayer || this.playbackGeneration !== expectedGeneration)) return;
    this.playbackGeneration += 1;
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
