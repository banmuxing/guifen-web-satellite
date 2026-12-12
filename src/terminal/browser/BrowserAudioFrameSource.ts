import type {
  AudioFrameSource,
  AudioFrameSourceCallbacks,
} from "../../core/AudioFrameSource.ts";

export interface BrowserAudioFrameSourceOptions {
  /** Number of samples per frame; must be a power of two between 128 and 32768. */
  fftSize?: number;
}

/**
 * Browser adapter that converts a supplied MediaStream into mono PCM frames.
 * It never requests or stops the microphone track; the terminal owns that stream.
 */
export class BrowserAudioFrameSource implements AudioFrameSource {
  private audioContext: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private frameBuffer: Float32Array<ArrayBuffer> | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;
  private animationFrameId: number | null = null;
  private running = false;
  private callbacks: AudioFrameSourceCallbacks | null = null;
  private readonly fftSize: number;
  private readonly stream: MediaStream;

  constructor(
    stream: MediaStream,
    options: BrowserAudioFrameSourceOptions = {},
  ) {
    this.stream = stream;
    this.fftSize = options.fftSize ?? 2048;
    if (this.fftSize < 128 || this.fftSize > 32768 || (this.fftSize & (this.fftSize - 1)) !== 0) {
      throw new Error("音频帧 fftSize 必须是 128 到 32768 之间的 2 次幂");
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  get sampleRate(): number | null {
    return this.audioContext?.sampleRate ?? null;
  }

  async start(callbacks: AudioFrameSourceCallbacks): Promise<void> {
    if (this.running) return;
    if (this.stream.getAudioTracks().length === 0) {
      throw new Error("音频帧采集无法启动：没有可用的麦克风音轨");
    }
    if (!window.AudioContext) {
      throw new Error("当前浏览器不支持 Web Audio API，无法采集 PCM 音频帧");
    }

    this.callbacks = callbacks;
    try {
      this.audioContext = new AudioContext();
      await this.audioContext.resume();
      this.source = this.audioContext.createMediaStreamSource(this.stream);
      this.running = true;

      if (this.audioContext.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        await this.startWorklet();
      } else {
        this.startAnalyserFallback();
      }
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.callbacks = null;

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
      if (context.state !== "closed") await context.close();
    }
  }

  private async startWorklet(): Promise<void> {
    if (!this.audioContext || !this.source) throw new Error("音频帧采集上下文尚未初始化");
    const processorUrl = new URL("../../services/vad/vad-audio-processor.js", import.meta.url);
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
      if (!this.running || event.data?.type !== "audio-frame" || !event.data.samples) return;
      this.emitFrame(event.data.samples);
    };
    node.onprocessorerror = () => {
      const error = new Error("浏览器 AudioWorklet 音频帧处理器发生错误");
      this.callbacks?.onError(error);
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
    if (!this.audioContext || !this.source) throw new Error("音频帧采集上下文尚未初始化");
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = this.fftSize;
    this.analyser.smoothingTimeConstant = 0;
    this.source.connect(this.analyser);
    this.frameBuffer = new Float32Array(this.analyser.fftSize);
    this.sampleFrame();
  }

  private sampleFrame = (): void => {
    if (!this.running || !this.analyser || !this.frameBuffer) return;
    this.analyser.getFloatTimeDomainData(this.frameBuffer);
    this.emitFrame(this.frameBuffer);
    this.animationFrameId = window.requestAnimationFrame(this.sampleFrame);
  };

  private emitFrame(samples: Float32Array): void {
    const sampleRate = this.audioContext?.sampleRate;
    if (!sampleRate) return;
    this.callbacks?.onFrame({
      samples,
      sampleRate,
      timestampMs: performance.now(),
    });
  }
}
