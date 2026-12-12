import { type BrowserMicrophoneSession, type MicrophoneAudioProcessingOptions } from "../audio/BrowserMicrophoneSession";
import type { AudioFrameSource } from "../../core/AudioFrameSource.ts";
import { VoiceActivityMonitor } from "./VoiceActivityMonitor";
import type { VoiceActivityDetectorOptions } from "./VoiceActivityDetector";
import type { VoiceActivityFrameResult } from "./VoiceActivityDetector";
import { encodeMonoPcm16Wav } from "./encodePcmWav";
import type { SpeechPresenceGate } from "../../core/AudioDetectionProviders.ts";
import {
  PlaybackSpeechBuffer,
  resolvePlaybackSpeechPresence,
  shouldInterruptPlaybackSpeech,
  type PlaybackSpeechPresenceObservation,
} from "./PlaybackSpeechPresence.ts";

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
  onSegment?(audio: Blob, durationMs: number, segmentStartedAt: number, speechPresenceConfirmed: boolean, segmentAudioStartSample: number): void;
  onPlaybackSpeechPresence?(observation: PlaybackSpeechPresenceObservation): void;
  onPlaybackSpeechStart?(): void;
  onPlaybackSpeechSegment?(audio: Blob, durationMs: number, segmentStartedAt: number, segmentAudioStartSample: number): void;
  onPlaybackSpeechCaptureFinished?(captured: boolean): void;
  onAudioFrame?(samples: Float32Array, sampleRate: number): void;
  onError?(error: unknown): void;
}

export interface ContinuousListeningOptions {
  monitor?: VoiceActivityDetectorOptions;
  /** Browser composition supplies the platform-specific PCM frame source. */
  audioFrameSourceFactory(stream: MediaStream): AudioFrameSource;
  microphoneSession: BrowserMicrophoneSession;
  preRollFrames?: number;
  maxSpeechDurationMs?: number;
  /** Required local speech gate; the browser composition factory supplies the current Sherpa implementation. */
  speechPresenceGate: SpeechPresenceGate;
}

/**
 * Captures one shared microphone stream. RMS VAD finds candidate utterances;
 * an injected local speech-presence gate must also confirm speech before
 * an audio Blob can leave this service through onSegment.
 */
export class ContinuousListeningService {
  private stream: MediaStream | null = null;
  private monitor: VoiceActivityMonitor | null = null;
  private active = false;
  private suspended = false;
  private reconfiguring = false;
  private lastMonitorError: unknown = null;
  private state: ContinuousListeningState = "stopped";
  private readonly preRoll: Float32Array[] = [];
  private segmentFrames: Float32Array[] | null = null;
  private segmentSampleCount = 0;
  private segmentStartedAt = 0;
  private segmentAudioStartSample = 0;
  private totalInputSamples16k = 0;
  private discardCurrentSpeech = false;
  private sampleRate = 48000;
  private readonly preRollFrames: number;
  private readonly maxSpeechDurationMs: number;
  private readonly microphoneSession: BrowserMicrophoneSession;
  private readonly speechPresenceGate: SpeechPresenceGate;
  private readonly playbackSpeechBuffer: PlaybackSpeechBuffer;
  private playbackInterruptionSignaled = false;
  private conversationSessionActive = false;

  constructor(
    private readonly callbacks: ContinuousListeningCallbacks = {},
    private readonly options: ContinuousListeningOptions,
  ) {
    if (!options.microphoneSession) {
      throw new Error("ContinuousListeningService 必须使用终端提供的共享麦克风会话");
    }
    this.microphoneSession = options.microphoneSession;
    this.preRollFrames = Math.max(0, Math.floor(options.preRollFrames ?? 4));
    this.maxSpeechDurationMs = options.maxSpeechDurationMs ?? 20000;
    if (!options.speechPresenceGate) {
      throw new Error("ContinuousListeningService 必须注入本地人声检测 Gate");
    }
    this.speechPresenceGate = options.speechPresenceGate;
    this.playbackSpeechBuffer = new PlaybackSpeechBuffer(this.preRollFrames, this.maxSpeechDurationMs);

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

  /** Switch to the longer, Sherpa-evidence-driven endpoint only inside an authorized wake session. */
  setConversationSessionActive(active: boolean): void {
    this.conversationSessionActive = active;
    this.monitor?.setSpeechEvidenceEndpointing(active && !this.suspended);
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
      this.callbacks.onStatus?.("麦克风已开启，本地人声过滤模型已就绪，正在校准环境噪声……");
    } catch (error) {
      await this.cleanup();
      this.setState("stopped");
      if (this.lastMonitorError !== error) this.callbacks.onError?.(error);
      this.lastMonitorError = null;
      throw error;
    }
  }

  /** Re-open the shared microphone with new browser processing constraints. */
  async reconfigureAudioProcessing(options: MicrophoneAudioProcessingOptions): Promise<void> {
    if (!this.active || !this.stream) throw new Error("自主监听尚未启动，无法切换音频处理");
    if (this.microphoneSession.activeUsers !== 1) throw new Error("当前麦克风还有其他使用者，暂时不能切换音频处理");

    const previous = this.microphoneSession.getAudioTrackDiagnostics();
    if (!previous || previous.echoCancellation === undefined || previous.noiseSuppression === undefined || previous.autoGainControl === undefined) {
      throw new Error("浏览器未提供完整音频处理状态，无法进行可靠的 AEC 对照");
    }

    const wasSuspended = this.suspended;
    this.reconfiguring = true;
    this.suspended = true;
    this.monitor?.setSpeechEvidenceEndpointing(false);
    this.clearBuffers();
    this.speechPresenceGate.reset();
    await this.stopMonitor();
    this.stream = null;
    this.microphoneSession.release();

    try {
      this.microphoneSession.setAudioProcessingOptions(options);
      this.stream = await this.microphoneSession.acquire();
      await this.startMonitor(false);
      this.suspended = wasSuspended;
      this.monitor?.setSpeechEvidenceEndpointing(this.conversationSessionActive && !this.suspended);
      if (wasSuspended) this.setState("paused");
      this.callbacks.onStatus?.("麦克风音轨已重新申请；请检查浏览器实际应用的音频设置");
    } catch (error) {
      try {
        await this.stopMonitor();
        if (this.stream) {
          this.stream = null;
          this.microphoneSession.release();
        }
        this.microphoneSession.setAudioProcessingOptions({
          echoCancellation: previous.echoCancellation,
          noiseSuppression: previous.noiseSuppression,
          autoGainControl: previous.autoGainControl,
          ...(previous.sampleRate ? { sampleRate: previous.sampleRate } : {}),
        });
        this.stream = await this.microphoneSession.acquire();
        await this.startMonitor(false);
        this.suspended = wasSuspended;
        this.monitor?.setSpeechEvidenceEndpointing(this.conversationSessionActive && !this.suspended);
        if (wasSuspended) this.setState("paused");
      } catch (restoreError) {
        await this.cleanup();
        this.setState("stopped");
        throw new Error(`切换失败，且恢复原麦克风设置失败：${restoreError instanceof Error ? restoreError.message : String(restoreError)}`);
      }
      throw error;
    } finally {
      this.reconfiguring = false;
    }
  }

  async stop(): Promise<void> {
    await this.cleanup();
    this.setState("stopped");
    this.callbacks.onStatus?.("自主监听已关闭，麦克风已释放");
  }

  /**
   * TTS 播报期间进入本地观察模式：
   * KWS 与 Sherpa 人声检测继续处理同一条 PCM 流。播报期间仅维护最多 4 帧滚动预缓存；
   * RMS 候选开始后缓存有上限的片段，Sherpa 确认且持续达到阈值后才触发打断。
   * 打断后保留完整片段，但仍受唤醒授权门控保护。
   */
  async suspend(): Promise<void> {
    if (!this.active || this.suspended) return;
    this.suspended = true;
    this.monitor?.setSpeechEvidenceEndpointing(false);
    this.clearBuffers();
    this.speechPresenceGate.reset();
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.monitor?.reset({ recalibrate: false });
    this.setState("paused");
    this.callbacks.onStatus?.("桂芬儿正在播报：本地唤醒与人声检测均在运行；播报音频不会提交 ASR");
  }

  /** TTS 播报结束后恢复检测，不重启麦克风或音频采集链路。 */
  async resume(): Promise<void> {
    if (!this.active || !this.suspended || !this.stream) return;
    this.suspended = false;
    this.monitor?.setSpeechEvidenceEndpointing(this.conversationSessionActive);
    this.speechPresenceGate.reset();
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.monitor?.reset({ recalibrate: false });
    this.setState("listening");
    this.callbacks.onStatus?.("播报结束，已恢复本地人声过滤");
  }

  async dispose(): Promise<void> {
    await this.stop();
    this.speechPresenceGate.dispose();
  }

  private async startMonitor(resetSampleClock = true): Promise<void> {
    if (!this.stream) throw new Error("麦克风音轨尚未准备好");

    if (resetSampleClock) this.totalInputSamples16k = 0;
    this.clearBuffers();
    await this.speechPresenceGate.load();

    const monitor = new VoiceActivityMonitor(this.options.audioFrameSourceFactory(this.stream), {
      onAudioFrame: (samples, sampleRate, result) => this.handleAudioFrame(samples, result, sampleRate),
      onError: (error) => {
        this.lastMonitorError = error;
        this.callbacks.onError?.(error);
        if (!this.reconfiguring) void this.stop();
      },
    }, this.options.monitor);

    this.monitor = monitor;
    await monitor.start();
    monitor.setSpeechEvidenceEndpointing(this.conversationSessionActive && !this.suspended);
    this.sampleRate = monitor.sampleRate ?? 48000;
    this.setState("calibrating");
  }

  private handleAudioFrame(samples: Float32Array, result: VoiceActivityFrameResult, sampleRate: number): boolean | void {
    if (!this.active) return;
    const frameStartSample = Math.round(this.totalInputSamples16k);
    // KWS receives the original frame first and is never gated by Sherpa.
    this.callbacks.onAudioFrame?.(samples, sampleRate);
    // Keep the sample clock aligned with KWS even while observing speech during TTS.
    this.totalInputSamples16k += samples.length * 16000 / sampleRate;

    let speechSeen = false;
    try {
      speechSeen = this.speechPresenceGate.processFrame(samples, sampleRate, result.speechStarted);
    } catch (error) {
      this.callbacks.onError?.(error);
      void this.stop();
      return;
    }

    if (this.suspended) {
      // Keep only a bounded in-memory candidate buffer while playback is active.
      // It is never encoded or exposed unless Sherpa confirms the candidate.
      const capture = this.playbackSpeechBuffer.pushFrame(
        samples,
        result,
        sampleRate,
        frameStartSample,
      );

      if (capture.tooLong) {
        this.callbacks.onStatus?.("播报期间插话超过时长限制，本段音频已丢弃");
      }

      if (
        capture.capturing
        && !this.playbackInterruptionSignaled
        && shouldInterruptPlaybackSpeech(speechSeen, result.phase, result.speechDurationMs)
      ) {
        this.playbackInterruptionSignaled = true;
        this.callbacks.onPlaybackSpeechStart?.();
      }

      const observation = resolvePlaybackSpeechPresence(result, this.speechPresenceGate);
      if (observation) this.callbacks.onPlaybackSpeechPresence?.(observation);

      if (result.speechEnded && this.playbackInterruptionSignaled) {
        let captured = false;
        const segment = capture.segment;
        if (segment && observation?.candidateAccepted && observation.speechDetected) {
          const audio = encodeMonoPcm16Wav(segment.frames, sampleRate);
          captured = true;
          this.callbacks.onPlaybackSpeechSegment?.(
            audio,
            segment.durationMs,
            segment.segmentStartedAt,
            segment.segmentAudioStartSample,
          );
          // Reuse the existing wake-word authorization and ASR gate. Without a
          // wake phrase, App keeps this Blob locally and does not upload it.
          this.callbacks.onSegment?.(
            audio,
            segment.durationMs,
            segment.segmentStartedAt,
            true,
            segment.segmentAudioStartSample,
          );
        }

        this.playbackInterruptionSignaled = false;
        this.suspended = false;
        this.monitor?.setSpeechEvidenceEndpointing(this.conversationSessionActive);
        this.speechPresenceGate.reset();
        this.playbackSpeechBuffer.reset();
        this.monitor?.reset({ recalibrate: false });
        this.setState("listening");
        this.callbacks.onStatus?.(
          captured
            ? "已停止播报并保留插话音频；正在检查唤醒授权"
            : "已停止播报，但未能形成有效插话音频；已恢复监听",
        );
        this.callbacks.onPlaybackSpeechCaptureFinished?.(captured);
      }

      return;
    }

    if (result.phase === "calibrating") {
      this.setState("calibrating");
    } else if (result.phase === "speech") {
      this.setState("speech");
    } else if (!this.segmentFrames) {
      this.setState("listening");
    }

    if (result.speechStarted) {
      const preRollSampleCount = this.preRoll.reduce((total, frame) => total + frame.length, 0);
      this.segmentAudioStartSample = Math.max(0, frameStartSample - Math.round(preRollSampleCount * 16000 / sampleRate));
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
      const localSpeechConfirmed = this.speechPresenceGate.consumeSegment();
      if (this.segmentFrames && !this.discardCurrentSpeech && result.accepted) {
        const audio = encodeMonoPcm16Wav(this.segmentFrames, this.sampleRate);
        this.callbacks.onStatus?.(localSpeechConfirmed
          ? "本地人声检测通过，等待唤醒门控确认"
          : "候选声音已在本地缓存，等待唤醒词结果；尚未上传 ASR");
        // The app waits for the asynchronous KWS queue before deciding. A wake
        // phrase spoken in this same utterance is valid speech evidence even if
        // Silero misses that quiet wake phrase.
        this.callbacks.onSegment?.(
          audio,
          result.speechDurationMs,
          this.segmentStartedAt,
          localSpeechConfirmed,
          this.segmentAudioStartSample,
        );
      } else if (!this.discardCurrentSpeech) {
        this.callbacks.onStatus?.("检测到声音，但时长不足，已忽略");
      }

      this.segmentFrames = null;
      this.segmentSampleCount = 0;
      this.segmentStartedAt = 0;
      this.segmentAudioStartSample = 0;
      this.discardCurrentSpeech = false;
      this.preRoll.length = 0;
      this.setState("listening");
    }

    return this.conversationSessionActive ? this.speechPresenceGate.isSpeechActive : undefined;
  }

  private rememberPreRoll(samples: Float32Array): void {
    if (this.preRollFrames === 0) return;
    this.preRoll.push(samples.slice());
    while (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
  }

  private async stopMonitor(): Promise<void> {
    const monitor = this.monitor;
    this.monitor = null;
    if (monitor) await monitor.stop();
  }

  private async cleanup(): Promise<void> {
    this.active = false;
    this.suspended = false;
    this.conversationSessionActive = false;

    if (this.monitor) {
      const monitor = this.monitor;
      this.monitor = null;
      await monitor.stop();
    }

    if (this.stream) {
      this.stream = null;
      this.microphoneSession.release();
    }

    this.speechPresenceGate.reset();
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.clearBuffers();
  }

  private clearBuffers(): void {
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.preRoll.length = 0;
    this.segmentFrames = null;
    this.segmentSampleCount = 0;
    this.segmentStartedAt = 0;
    this.segmentAudioStartSample = 0;
    this.discardCurrentSpeech = false;
  }

  private setState(state: ContinuousListeningState): void {
    if (this.state === state) return;
    this.state = state;
    this.callbacks.onStateChange?.(state);
  }
}
