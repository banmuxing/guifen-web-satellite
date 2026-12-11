import { BrowserMicrophoneSession } from "../audio/BrowserMicrophoneSession";
import {
  BrowserVoiceActivityMonitor,
  type BrowserVoiceActivityMonitorOptions,
} from "./BrowserVoiceActivityMonitor";
import type { VoiceActivityFrameResult } from "./VoiceActivityDetector";
import { encodeMonoPcm16Wav } from "./encodePcmWav";

export type ContinuousListeningState =
  | "stopped"
  | "requesting-permission"
  | "calibrating"
  | "paused"
  | "listening"
  | "speech";

export interface ContinuousListeningCallbacks {
  onStateChange?(state: ContinuousListeningState): void;
  onStatus?(message: string): void;
  onSegment?(audio: Blob, durationMs: number, segmentStartedAt: number): void;
  onAudioFrame?(samples: Float32Array, sampleRate: number): void;
  onError?(error: unknown): void;
}

export interface ContinuousListeningOptions {
  monitor?: BrowserVoiceActivityMonitorOptions;
  /** 与手动录音共享的麦克风会话。 */
  microphoneSession?: BrowserMicrophoneSession;
  /** 语音开始前保留的 PCM 帧数，默认约 170ms（2048/48kHz × 4）。 */
  preRollFrames?: number;
  /** 单段语音的最大缓存时长，默认 20 秒。 */
  maxSpeechDurationMs?: number;
}

/**
 * 自主监听生命周期管理器。
 *
 * 它只申请一条麦克风流，并将同一条流交给 VAD。
 * VAD 检测到语音段后，使用本地 PCM 缓冲和 WAV 编码生成 Blob，
 * 再通过 onSegment 交给上层 ASR；本类不依赖页面、聊天中枢或 Nestor。
 */
export class ContinuousListeningService {
  private stream: MediaStream | null = null;
  private monitor: BrowserVoiceActivityMonitor | null = null;
  private active = false;
  private suspended = false;
  private lastMonitorError: unknown = null;
  private state: ContinuousListeningState = "stopped";
  private readonly preRoll: Float32Array[] = [];
  private segmentFrames: Float32Array[] | null = null;
  private segmentSampleCount = 0;
  private segmentStartedAt = 0;
  private discardCurrentSpeech = false;
  private sampleRate = 48000;
  private readonly preRollFrames: number;
  private readonly maxSpeechDurationMs: number;
  private readonly microphoneSession: BrowserMicrophoneSession;

  constructor(
    private readonly callbacks: ContinuousListeningCallbacks = {},
    private readonly options: ContinuousListeningOptions = {},
  ) {
    this.microphoneSession = options.microphoneSession ?? new BrowserMicrophoneSession();
    this.preRollFrames = Math.max(0, Math.floor(options.preRollFrames ?? 4));
    this.maxSpeechDurationMs = options.maxSpeechDurationMs ?? 20000;

    if (!Number.isFinite(this.maxSpeechDurationMs) || this.maxSpeechDurationMs <= 0) {
      throw new Error("最大语音时长必须是大于 0 的有限数值");
    }
  }

  get isActive(): boolean {
    return this.active;
  }

  get currentState(): ContinuousListeningState {
    return this.state;
  }

  async start(): Promise<void> {
    if (this.active) return;

    if (!window.isSecureContext) {
      const error = new Error("持续监听需要通过 HTTPS 页面访问");
      this.callbacks.onError?.(error);
      throw error;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const error = new Error("当前浏览器不支持麦克风采集");
      this.callbacks.onError?.(error);
      throw error;
    }

    this.setState("requesting-permission");
    this.callbacks.onStatus?.("正在请求麦克风权限……");

    this.lastMonitorError = null;

    try {
      this.stream = await this.microphoneSession.acquire();

      this.active = true;
      await this.startMonitor();
      this.callbacks.onStatus?.("麦克风已开启，正在校准环境噪声……");
    } catch (error) {
      await this.cleanup();
      this.setState("stopped");
      if (this.lastMonitorError !== error) this.callbacks.onError?.(error);
      this.lastMonitorError = null;
      throw error;
    }
  }

  async stop(): Promise<void> {
    await this.cleanup();
    this.setState("stopped");
    this.callbacks.onStatus?.("自主监听已关闭，麦克风已释放");
  }

  /** TTS 播报期间暂停 VAD 分析，但继续向本地唤醒词引擎提供同一条 PCM 流。 */
  async suspend(): Promise<void> {
    if (!this.active || this.suspended) return;
    this.suspended = true;
    this.clearBuffers();
    this.setState("paused");
    this.callbacks.onStatus?.("桂芬儿正在播报：VAD 暂停，本地唤醒词仍在运行");
  }

  /** TTS 播报结束后重置 VAD 校准，不重启麦克风或音频采集链路。 */
  async resume(): Promise<void> {
    if (!this.active || !this.suspended || !this.stream) return;
    this.suspended = false;
    this.monitor?.reset({ recalibrate: false });
    this.setState("listening");
    this.callbacks.onStatus?.("播报结束，已恢复监听");
  }

  async dispose(): Promise<void> {
    await this.stop();
  }

  private async startMonitor(): Promise<void> {
    if (!this.stream) throw new Error("麦克风音轨尚未准备好");

    this.clearBuffers();
    const monitor = new BrowserVoiceActivityMonitor({
      onAudioFrame: (samples, result) => this.handleAudioFrame(samples, result),
      onError: (error) => {
        this.lastMonitorError = error;
        this.callbacks.onError?.(error);
        void this.stop();
      },
    }, this.options.monitor);

    this.monitor = monitor;
    await monitor.start(this.stream);
    this.sampleRate = monitor.sampleRate ?? 48000;
    this.setState("calibrating");
  }

  private handleAudioFrame(samples: Float32Array, result: VoiceActivityFrameResult): void {
    if (!this.active) return;
    this.callbacks.onAudioFrame?.(samples, this.monitor?.sampleRate ?? this.sampleRate);
    if (this.suspended) return;

    if (result.phase === "calibrating") {
      this.setState("calibrating");
    } else if (result.phase === "speech") {
      this.setState("speech");
    } else if (!this.segmentFrames) {
      this.setState("listening");
    }

    if (result.speechStarted) {
      this.segmentFrames = [
        ...this.preRoll.map((frame) => frame.slice()),
        samples.slice(),
      ];
      this.segmentStartedAt = Date.now();
      this.segmentSampleCount = samples.length * (this.preRoll.length + 1);
      this.preRoll.length = 0;
    } else if (this.segmentFrames) {
      this.segmentFrames.push(samples.slice());
      this.segmentSampleCount += samples.length;
    } else {
      this.rememberPreRoll(samples);
    }

    if (this.segmentFrames && !this.discardCurrentSpeech) {
      const durationMs = (this.segmentSampleCount / this.sampleRate) * 1000;
      if (durationMs > this.maxSpeechDurationMs) {
        this.segmentFrames = null;
        this.segmentSampleCount = 0;
        this.discardCurrentSpeech = true;
        this.callbacks.onStatus?.("单段语音超过时长限制，本段已丢弃；请分段说话");
      }
    }

    if (result.speechEnded) {
      if (this.segmentFrames && !this.discardCurrentSpeech && result.accepted) {
        const audio = encodeMonoPcm16Wav(this.segmentFrames, this.sampleRate);
        this.callbacks.onStatus?.("检测到一段语音，已在本地生成 WAV 音频");
        this.callbacks.onSegment?.(audio, result.speechDurationMs, this.segmentStartedAt);
      } else if (!this.discardCurrentSpeech) {
        this.callbacks.onStatus?.("检测到声音，但时长不足，已忽略");
      }

      this.segmentFrames = null;
      this.segmentSampleCount = 0;
      this.segmentStartedAt = 0;
      this.discardCurrentSpeech = false;
      this.preRoll.length = 0;
      this.setState("listening");
    }
  }

  private rememberPreRoll(samples: Float32Array): void {
    if (this.preRollFrames === 0) return;

    this.preRoll.push(samples.slice());
    while (this.preRoll.length > this.preRollFrames) {
      this.preRoll.shift();
    }
  }

  private async cleanup(): Promise<void> {
    this.active = false;
    this.suspended = false;

    if (this.monitor) {
      const monitor = this.monitor;
      this.monitor = null;
      await monitor.stop();
    }

    if (this.stream) {
      this.stream = null;
      this.microphoneSession.release();
    }
    this.clearBuffers();
  }

  private clearBuffers(): void {
    this.preRoll.length = 0;
    this.segmentFrames = null;
    this.segmentSampleCount = 0;
    this.segmentStartedAt = 0;
    this.discardCurrentSpeech = false;
  }

  private setState(state: ContinuousListeningState): void {
    if (this.state === state) return;
    this.state = state;
    this.callbacks.onStateChange?.(state);
  }
}
