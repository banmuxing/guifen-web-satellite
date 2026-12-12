import {
  VoiceActivityDetector,
  type VoiceActivityDetectorOptions,
  type VoiceActivityFrameResult,
} from "./VoiceActivityDetector";

export interface BrowserVoiceActivityMonitorCallbacks {
  /** Return current Sherpa speech activity to drive conversation endpointing. */
  onAudioFrame?(samples: Float32Array, result: VoiceActivityFrameResult): boolean | void;
  onFrame?(result: VoiceActivityFrameResult): void;
  onSpeechStart?(): void;
  onSpeechEnd?(result: VoiceActivityFrameResult): void;
  onError?(error: unknown): void;
}

export interface BrowserVoiceActivityMonitorOptions {
  detector?: VoiceActivityDetectorOptions;
  /** 每个送入 VAD 的 PCM 帧样本数，默认 2048。 */
  fftSize?: number;
}

/**
 * 浏览器 VAD 采样器。
 *
 * 优先使用 AudioWorklet 在音频渲染线程中持续采样，不依赖页面动画帧，
 * 因此不会因后台标签页的 requestAnimationFrame 节流而停止检测。
 * 不支持 AudioWorklet 的环境回退到 AnalyserNode + requestAnimationFrame。
 *
 * 使用调用方传入的 MediaStream，不申请第二路麦克风，也不负责停止音轨。
 */
export class BrowserVoiceActivityMonitor {
  private audioContext: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private frameBuffer: Float32Array<ArrayBuffer> | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;
  private animationFrameId: number | null = null;
  private detector: VoiceActivityDetector;
  private running = false;

  constructor(
    private readonly callbacks: BrowserVoiceActivityMonitorCallbacks = {},
    options: BrowserVoiceActivityMonitorOptions = {},
  ) {
    this.detector = new VoiceActivityDetector(options.detector);
    const fftSize = options.fftSize ?? 2048;

    if (fftSize < 128 || fftSize > 32768 || (fftSize & (fftSize - 1)) !== 0) {
      throw new Error("VAD fftSize 必须是 128 到 32768 之间的 2 次幂");
    }

    this.fftSize = fftSize;
  }

  private readonly fftSize: number;

  get isRunning(): boolean {
    return this.running;
  }

  /** 重置 VAD 状态，但保持同一条麦克风流和 AudioWorklet。 */
  reset(options: { recalibrate?: boolean } = {}): void {
    this.detector.reset(options);
  }

  setSpeechEvidenceEndpointing(enabled: boolean): void {
    this.detector.setSpeechEvidenceEndpointing(enabled);
  }

  get sampleRate(): number | null {
    return this.audioContext?.sampleRate ?? null;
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
      this.detector.reset();

      if (this.audioContext.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        await this.startWorklet();
      } else {
        this.startAnalyserFallback();
      }

      this.running = true;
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

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.onprocessorerror = null;
      this.workletNode.port.close();
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    this.silentGain?.disconnect();
    this.silentGain = null;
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

  private async startWorklet(): Promise<void> {
    if (!this.audioContext || !this.source) {
      throw new Error("VAD 音频上下文尚未初始化");
    }

    const processorUrl = new URL("./vad-audio-processor.js", import.meta.url);
    await this.audioContext.audioWorklet.addModule(processorUrl);

    const node = new AudioWorkletNode(this.audioContext, "guifen-vad-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { frameSize: this.fftSize },
    });

    node.port.onmessage = (event: MessageEvent<{ type?: string; samples?: Float32Array }>) => {
      if (!this.running && !this.audioContext) return;
      if (event.data?.type !== "audio-frame" || !event.data.samples) return;
      this.processSamples(event.data.samples);
    };

    node.onprocessorerror = () => {
      const error = new Error("VAD AudioWorklet 处理器发生错误");
      this.callbacks.onError?.(error);
      void this.stop();
    };

    const silentGain = this.audioContext.createGain();
    silentGain.gain.value = 0;

    this.source.connect(node);
    node.connect(silentGain);
    silentGain.connect(this.audioContext.destination);

    this.workletNode = node;
    this.silentGain = silentGain;
  }

  private startAnalyserFallback(): void {
    if (!this.audioContext || !this.source) {
      throw new Error("VAD 音频上下文尚未初始化");
    }

    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = this.fftSize;
    this.analyser.smoothingTimeConstant = 0;
    this.source.connect(this.analyser);
    this.frameBuffer = new Float32Array(this.analyser.fftSize);
  }

  private processSamples(samples: Float32Array): void {
    const timestampMs = performance.now();
    const result = this.detector.processFrame(samples, timestampMs);
    const speechEvidenceActive = this.callbacks.onAudioFrame?.(samples, result);
    if (typeof speechEvidenceActive === "boolean") {
      this.detector.updateSpeechEvidence(speechEvidenceActive, performance.now());
    }

    if (result.speechStarted) {
      this.callbacks.onSpeechStart?.();
    }

    if (result.speechEnded) {
      this.callbacks.onSpeechEnd?.(result);
    }

    this.callbacks.onFrame?.(result);
  }

  private sampleFrame = (): void => {
    if (!this.running || !this.analyser || !this.frameBuffer) return;

    this.analyser.getFloatTimeDomainData(this.frameBuffer);
    this.processSamples(this.frameBuffer);
    this.animationFrameId = window.requestAnimationFrame(this.sampleFrame);
  };
}
