import type { CapabilityEvent, CapabilityFault, CapabilitySnapshot, ObservableCapability } from "../../core/CapabilityState.ts";
import type { AudioInputCapability, AudioInputLease, AudioInputProcessingOptions, AudioInputStateChange } from "../../core/AudioInputCapability.ts";
import type { AudioPayload } from "../../core/AudioPayload.ts";
import type { SpeechSegmentMetadata } from "../../core/SpeechSegmentMetadata.ts";
import { VoiceActivityMonitor } from "./VoiceActivityMonitor.ts";
import type { VoiceActivityDetectorOptions } from "./VoiceActivityDetector.ts";
import type { VoiceActivityFrameResult } from "./VoiceActivityDetector.ts";
import { encodeMonoPcm16Wav } from "./encodePcmWav.ts";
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

export type ContinuousListeningSnapshot = CapabilitySnapshot<ContinuousListeningState>;

export interface ContinuousListeningCallbacks {
  onStateChange?(state: ContinuousListeningState): void;
  onStatus?(message: string): void;
  onSegment?(audio: AudioPayload, durationMs: number, segmentStartedAt: number, speechPresenceConfirmed: boolean, segmentAudioStartSample: number, metadata: SpeechSegmentMetadata): void;
  onPlaybackSpeechPresence?(observation: PlaybackSpeechPresenceObservation): void;
  onPlaybackSpeechStart?(): void;
  onPlaybackSpeechSegment?(audio: AudioPayload, durationMs: number, segmentStartedAt: number, segmentAudioStartSample: number): void;
  onPlaybackSpeechCaptureFinished?(captured: boolean): void;
  onAudioFrame?(samples: Float32Array, sampleRate: number): void;
  onError?(error: unknown): void;
  onInputStateChange?(change: AudioInputStateChange): void;
}

export interface ContinuousListeningOptions {
  monitor?: VoiceActivityDetectorOptions;
  audioInput: AudioInputCapability;
  preRollFrames?: number;
  maxSpeechDurationMs?: number;
  /** Required local speech gate; the browser composition factory supplies the current Sherpa implementation. */
  speechPresenceGate: SpeechPresenceGate;
}

/**
 * Captures one shared microphone stream. RMS VAD finds candidate utterances;
 * an injected local speech-presence gate must also confirm speech before
 * an AudioPayload can leave this service through onSegment.
 */
export class ContinuousListeningService implements ObservableCapability<ContinuousListeningState> {
  private inputLease: AudioInputLease | null = null;
  private monitor: VoiceActivityMonitor | null = null;
  private active = false;
  private suspended = false;
  private reconfiguring = false;
  private lastMonitorError: unknown = null;
  private state: ContinuousListeningState = "stopped";
  private fault: CapabilityFault | null = null;
  private readonly eventListeners = new Set<(event: CapabilityEvent<ContinuousListeningState>) => void>();
  private disposed = false;
  private readonly preRoll: { readonly samples: Float32Array; readonly timestampMs: number }[] = [];
  private segmentFrames: Float32Array[] | null = null;
  private segmentSampleCount = 0;
  private segmentStartedAt = 0;
  private segmentStartedAtMonotonic = 0;
  private segmentAudioStartSample = 0;
  private totalInputSamples16k = 0;
  private captureSessionId: string | null = null;
  private nextSegmentSequence = 0;
  private discardCurrentSpeech = false;
  private sampleRate = 48000;
  private readonly preRollFrames: number;
  private readonly maxSpeechDurationMs: number;
  private readonly audioInput: AudioInputCapability;
  private readonly unsubscribeInputState: () => void;
  private readonly speechPresenceGate: SpeechPresenceGate;
  private readonly playbackSpeechBuffer: PlaybackSpeechBuffer;
  private playbackInterruptionSignaled = false;
  private playbackDecisionPending = false;
  private conversationSessionActive = false;
  private readonly callbacks: ContinuousListeningCallbacks;
  private readonly options: ContinuousListeningOptions;

  constructor(
    callbacks: ContinuousListeningCallbacks = {},
    options: ContinuousListeningOptions,
  ) {
    this.callbacks = callbacks;
    this.options = options;
    if (!options.audioInput) {
      throw new Error("ContinuousListeningService 必须注入终端音频输入能力");
    }
    this.audioInput = options.audioInput;
    this.unsubscribeInputState = this.audioInput.subscribe((change) => {
      this.callbacks.onInputStateChange?.(change);
      if (change.state === "device-lost" || change.state === "permission-denied" || change.state === "unavailable") {
        const code = change.state === "device-lost" ? "listening.microphone-device-lost"
          : change.state === "permission-denied" ? "listening.microphone-permission-denied"
          : "listening.microphone-unavailable";
        this.raiseFault(code, change.message ?? "麦克风输入已中断", true);
        this.callbacks.onStatus?.(change.message ?? "麦克风输入已中断");
        if (this.active) {
          void this.cleanup().finally(() => this.setState("stopped"));
        }
      }
    });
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

  getSnapshot(): ContinuousListeningSnapshot {
    return { state: this.state, fault: this.fault };
  }

  subscribeEvents(listener: (event: CapabilityEvent<ContinuousListeningState>) => void): () => void {
    if (this.disposed) return () => {};
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Switch to the longer, Sherpa-evidence-driven endpoint only inside an authorized wake session. */
  setConversationSessionActive(active: boolean): void {
    this.conversationSessionActive = active;
    this.monitor?.setSpeechEvidenceEndpointing(active && !this.suspended);
  }

  async start(): Promise<void> {
    if (this.active) return;

    this.setState("requesting-permission");
    this.callbacks.onStatus?.("正在请求麦克风权限……");
    this.lastMonitorError = null;

    try {
      this.captureSessionId = this.createCaptureSessionId();
      this.nextSegmentSequence = 0;
      this.inputLease = await this.audioInput.acquire();
      this.active = true;
      await this.startMonitor();
      this.clearFault();
      this.callbacks.onStatus?.("麦克风已开启，本地人声过滤模型已就绪，正在校准环境噪声……");
    } catch (error) {
      await this.cleanup();
      this.setState("stopped");
      if (!this.fault) this.raiseFault("listening.start-failed", error instanceof Error ? error.message : "自主监听启动失败", true);
      if (this.lastMonitorError !== error) this.callbacks.onError?.(error);
      this.lastMonitorError = null;
      throw error;
    }
  }

  /** Re-open the shared microphone with new browser processing constraints. */
  async reconfigureAudioProcessing(options: AudioInputProcessingOptions): Promise<void> {
    if (!this.active || !this.inputLease) throw new Error("自主监听尚未启动，无法切换音频处理");
    const previous = this.audioInput.getDiagnostics();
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
    const previousLease = this.inputLease;
    this.inputLease = null;
    await previousLease?.release();

    try {
      this.audioInput.configureProcessing(options);
      this.inputLease = await this.audioInput.acquire();
      await this.startMonitor(false);
      this.suspended = wasSuspended;
      this.monitor?.setSpeechEvidenceEndpointing(this.conversationSessionActive && !this.suspended);
      if (wasSuspended) this.setState("paused");
      this.callbacks.onStatus?.("麦克风音轨已重新申请；请检查浏览器实际应用的音频设置");
    } catch (error) {
      try {
        await this.stopMonitor();
        if (this.inputLease) {
          const failedLease = this.inputLease;
          this.inputLease = null;
          await failedLease.release();
        }
        this.audioInput.configureProcessing({
          echoCancellation: previous.echoCancellation,
          noiseSuppression: previous.noiseSuppression,
          autoGainControl: previous.autoGainControl,
          ...(previous.sampleRate ? { sampleRate: previous.sampleRate } : {}),
        });
        this.inputLease = await this.audioInput.acquire();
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
   * RMS 候选开始后缓存有上限的片段，Sherpa 确认且持续达到阈值后暂时降低 TTS 音量。
   * 片段交给现有唤醒授权与 ASR 流程；只有有效文本才真正停止播报。
   */
  async suspend(): Promise<void> {
    if (!this.active || this.suspended) return;
    this.suspended = true;
    this.monitor?.setSpeechEvidenceEndpointing(false);
    this.clearBuffers();
    this.speechPresenceGate.reset();
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.playbackDecisionPending = false;
    this.monitor?.reset({ recalibrate: false });
    this.setState("paused");
    this.callbacks.onStatus?.("桂芬儿正在播报：本地唤醒与人声检测均在运行；播报音频不会提交 ASR");
  }

  /** Whether a captured playback candidate is waiting for its ASR decision. */
  get isPlaybackDecisionPending(): boolean {
    return this.playbackDecisionPending;
  }

  /**
   * KWS detected a new wake phrase while an earlier playback candidate was
   * waiting for ASR. Retire that capture and start a fresh session so the
   * wake-command audio cannot be merged into the stale candidate's turn.
   */
  resumeCaptureAfterWake(): void {
    if (!this.active || !this.suspended || !this.playbackDecisionPending) return;
    this.playbackDecisionPending = false;
    this.playbackInterruptionSignaled = false;
    this.playbackSpeechBuffer.reset();
    this.speechPresenceGate.reset();
    this.monitor?.reset({ recalibrate: false });
    this.captureSessionId = this.createCaptureSessionId();
    this.nextSegmentSequence = 0;
  }

  /** Complete the ASR-backed interruption decision while keeping TTS observation active. */
  resolvePlaybackSpeechCandidate(): void {
    if (!this.active || !this.suspended) return;
    this.playbackDecisionPending = false;
    this.playbackInterruptionSignaled = false;
    this.playbackSpeechBuffer.reset();
    this.speechPresenceGate.reset();
    this.monitor?.reset({ recalibrate: false });
  }

  /** TTS 播报结束后恢复检测，不重启麦克风或音频采集链路。 */
  async resume(): Promise<void> {
    if (!this.active || !this.suspended || !this.inputLease) return;
    this.suspended = false;
    this.monitor?.setSpeechEvidenceEndpointing(this.conversationSessionActive);
    this.speechPresenceGate.reset();
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.playbackDecisionPending = false;
    this.monitor?.reset({ recalibrate: false });
    this.setState("listening");
    this.callbacks.onStatus?.("播报结束，已恢复本地人声过滤");
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    await this.stop();
    this.unsubscribeInputState();
    this.speechPresenceGate.dispose();
    this.disposed = true;
    this.eventListeners.clear();
  }

  private async startMonitor(resetSampleClock = true): Promise<void> {
    if (!this.inputLease) throw new Error("音频输入租约尚未准备好");

    if (resetSampleClock) this.totalInputSamples16k = 0;
    this.clearBuffers();
    await this.speechPresenceGate.load();

    const monitor = new VoiceActivityMonitor(this.inputLease.frames, {
      onAudioFrame: (samples, sampleRate, result, timestampMs) => this.handleAudioFrame(samples, result, sampleRate, timestampMs),
      onError: (error) => {
        this.lastMonitorError = error;
        this.raiseFault("listening.monitor-failed", error instanceof Error ? error.message : "自主监听检测器发生故障", true);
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

  private handleAudioFrame(samples: Float32Array, result: VoiceActivityFrameResult, sampleRate: number, timestampMs: number): boolean | void {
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
      this.raiseFault("listening.speech-gate-failed", error instanceof Error ? error.message : "本地人声检测发生故障", true);
      this.callbacks.onError?.(error);
      void this.stop();
      return;
    }

    if (this.suspended) {
      // While ASR decides a captured candidate, keep KWS flowing but do not
      // open a second candidate against the same playback utterance.
      if (this.playbackDecisionPending) return;
      // Keep only a bounded in-memory candidate buffer while playback is active.
      // It is never encoded or exposed unless Sherpa confirms the candidate.
      const capture = this.playbackSpeechBuffer.pushFrame(
        samples,
        result,
        sampleRate,
        frameStartSample,
        Date.now(),
        timestampMs,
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
          const metadata = this.createSegmentMetadata(
            segment.startedAtMonotonic,
            timestampMs,
            segment.durationMs,
            true,
          );
          captured = true;
          this.callbacks.onPlaybackSpeechSegment?.(
            audio,
            segment.durationMs,
            segment.segmentStartedAt,
            segment.segmentAudioStartSample,
          );
          // Reuse the existing wake-word authorization and ASR gate. Without a
          // wake phrase, App keeps this AudioPayload locally and does not upload it.
          this.callbacks.onSegment?.(
            audio,
            segment.durationMs,
            segment.segmentStartedAt,
            true,
            segment.segmentAudioStartSample,
            metadata,
          );
        }

        this.playbackDecisionPending = captured;
        if (!captured) {
          this.playbackInterruptionSignaled = false;
          this.speechPresenceGate.reset();
          this.playbackSpeechBuffer.reset();
          this.monitor?.reset({ recalibrate: false });
        }
        this.callbacks.onStatus?.(
          captured
            ? "已保留插话候选音频；正在检查唤醒授权，原播报暂时保留"
            : "候选声音未形成有效插话音频；已恢复播报观察",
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
      const preRollSampleCount = this.preRoll.reduce((total, frame) => total + frame.samples.length, 0);
      this.segmentAudioStartSample = Math.max(0, frameStartSample - Math.round(preRollSampleCount * 16000 / sampleRate));
      this.segmentFrames = [
        ...this.preRoll.map((frame) => frame.samples.slice()),
        samples.slice(),
      ];
      this.segmentStartedAtMonotonic = this.preRoll[0]?.timestampMs ?? timestampMs;
      this.segmentStartedAt = Date.now();
      this.segmentSampleCount = samples.length * (this.preRoll.length + 1);
      this.preRoll.length = 0;
    } else if (this.segmentFrames) {
      this.segmentFrames.push(samples.slice());
      this.segmentSampleCount += samples.length;
    } else {
      this.rememberPreRoll(samples, timestampMs);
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
          this.createSegmentMetadata(
            this.segmentStartedAtMonotonic,
            timestampMs,
            result.speechDurationMs,
            localSpeechConfirmed,
          ),
        );
      } else if (!this.discardCurrentSpeech) {
        this.callbacks.onStatus?.("检测到声音，但时长不足，已忽略");
      }

      this.segmentFrames = null;
      this.segmentSampleCount = 0;
      this.segmentStartedAt = 0;
      this.segmentStartedAtMonotonic = 0;
      this.segmentAudioStartSample = 0;
      this.discardCurrentSpeech = false;
      this.preRoll.length = 0;
      this.setState("listening");
    }

    return this.conversationSessionActive ? this.speechPresenceGate.isSpeechActive : undefined;
  }

  private rememberPreRoll(samples: Float32Array, timestampMs: number): void {
    if (this.preRollFrames === 0) return;
    this.preRoll.push({ samples: samples.slice(), timestampMs });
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

    if (this.inputLease) {
      const lease = this.inputLease;
      this.inputLease = null;
      await lease.release();
    }

    this.speechPresenceGate.reset();
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.playbackDecisionPending = false;
    this.clearBuffers();
    this.captureSessionId = null;
    this.nextSegmentSequence = 0;
  }

  private clearBuffers(): void {
    this.playbackSpeechBuffer.reset();
    this.playbackInterruptionSignaled = false;
    this.playbackDecisionPending = false;
    this.preRoll.length = 0;
    this.segmentFrames = null;
    this.segmentSampleCount = 0;
    this.segmentStartedAt = 0;
    this.segmentStartedAtMonotonic = 0;
    this.segmentAudioStartSample = 0;
    this.discardCurrentSpeech = false;
  }

  private createCaptureSessionId(): string {
    return globalThis.crypto?.randomUUID?.()
      ?? `capture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  private createSegmentMetadata(
    startedAtMonotonic: number,
    endedAtMonotonic: number,
    durationMs: number,
    speechPresenceConfirmed: boolean,
  ): SpeechSegmentMetadata {
    const captureSessionId = this.captureSessionId;
    if (!captureSessionId) {
      throw new Error("语音片段生成失败：当前没有活动的采集会话");
    }

    const sequence = this.nextSegmentSequence;
    this.nextSegmentSequence += 1;
    return Object.freeze({
      segmentId: `${captureSessionId}:${sequence}`,
      captureSessionId,
      sequence,
      startedAtMonotonic,
      endedAtMonotonic,
      capturedAtWallClock: Date.now(),
      speechPresenceConfirmed,
      durationMs,
    });
  }

  private raiseFault(code: string, message: string, recoverable: boolean): void {
    if (this.disposed) return;
    if (this.fault?.code === code && this.fault.message === message) return;
    const fault: CapabilityFault = { code, message, recoverable };
    this.fault = fault;
    this.emit({ type: "fault-raised", currentState: this.state, fault });
  }

  private clearFault(): void {
    if (!this.fault) return;
    this.fault = null;
    this.emit({ type: "fault-cleared", currentState: this.state });
  }

  private emit(event: CapabilityEvent<ContinuousListeningState>): void {
    if (this.disposed) return;
    for (const listener of this.eventListeners) listener(event);
  }

  private setState(state: ContinuousListeningState): void {
    if (this.state === state) return;
    const previousState = this.state;
    this.state = state;
    this.callbacks.onStateChange?.(state);
    this.emit({ type: "state-changed", previousState, currentState: state });
  }
}
