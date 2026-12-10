import {
  VoiceActivityDetector,
  type VoiceActivityDetectorOptions,
  type VoiceActivityFrameResult,
} from "./VoiceActivityDetector";

export interface BrowserVoiceActivityMonitorCallbacks {
  onFrame?(result: VoiceActivityFrameResult): void;
  onSpeechStart?(): void;
  onSpeechEnd?(result: VoiceActivityFrameResult): void;
  onError?(error: unknown): void;
}

export interface BrowserVoiceActivityMonitorOptions {
  detector?: VoiceActivityDetectorOptions;
  fftSize?: number;
}

/**
 * 浏览器 VAD 采样器。
 *
 * 使用传入的 MediaStream，不申请第二路麦克风权限，也不负责停止 stream。
 * 当前版本通过 AnalyserNode 在本地读取 PCM；后续可在不改变检测器契约的
 * 前提下替换为 AudioWorklet，以降低后台标签页节流带来的影响。
 */
export class BrowserVoiceActivityMonitor {
  private audioContext: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private frameBuffer: Float32Array<ArrayBuffer> | null = null;
  private animationFrameId: number | null = null;
  private detector: VoiceActivityDetector;
  private running = false;

  constructor(
    private readonly callbacks: BrowserVoiceActivityMonitorCallbacks = {},
    options: BrowserVoiceActivityMonitorOptions = {},
  ) {
    this.detector = new VoiceActivityDetector(options.detector);
    const fftSize = options.fftSize ?? 2048;

    if (fftSize < 32 || fftSize > 32768 || (fftSize & (fftSize - 1)) !== 0) {
      throw new Error("VAD fftSize 必须是 32 到 32768 之间的 2 次幂");
    }

    this.fftSize = fftSize;
  }

  private readonly fftSize: number;

  get isRunning(): boolean {
    return this.running;
  }

  async start(stream: MediaStream): Promise<void> {
    if (this.running) return;

    if (stream.getAudioTracks().length === 0) {
      throw new Error("VAD 无法启动：没有可用的麦克风音轨");
    }

    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) {
      throw new Error("当前浏览器不支持 Web Audio API，无法运行本地 VAD");
    }

    try {
      this.audioContext = new AudioContextConstructor();
      await this.audioContext.resume();

      this.source = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = this.fftSize;
      this.analyser.smoothingTimeConstant = 0;
      this.source.connect(this.analyser);
      this.frameBuffer = new Float32Array(this.analyser.fftSize);
      this.detector.reset();
      this.running = true;
      this.sampleFrame();
    } catch (error) {
      await this.stop();
      this.callbacks.onError?.(error);
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.running = false;

    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    this.source?.disconnect();
    this.analyser?.disconnect();
    this.source = null;
    this.analyser = null;
    this.frameBuffer = null;

    if (this.audioContext) {
      const context = this.audioContext;
      this.audioContext = null;
      if (context.state !== "closed") {
        await context.close();
      }
    }

    this.detector.reset();
  }

  private sampleFrame = (): void => {
    if (!this.running || !this.analyser || !this.frameBuffer) return;

    this.analyser.getFloatTimeDomainData(this.frameBuffer);
    const result = this.detector.processFrame(this.frameBuffer, performance.now());

    if (result.speechStarted) {
      this.callbacks.onSpeechStart?.();
    }

    if (result.speechEnded) {
      this.callbacks.onSpeechEnd?.(result);
    }

    this.callbacks.onFrame?.(result);
    this.animationFrameId = window.requestAnimationFrame(this.sampleFrame);
  };
}
