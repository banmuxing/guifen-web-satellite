/**
 * 本地语音活动检测（VAD）。
 *
 * 这是一个与浏览器音频采集、ASR、Nestor 均解耦的帧级检测器：
 * 调用方将 AudioWorklet / Web Audio 提供的 Float32 PCM 帧传入 processFrame，
 * 检测器只在本地计算 RMS，不上传音频，也不依赖第三方服务。
 *
 * v0.5.1 先交付可独立验证的检测核心；持续麦克风流和音频分段在后续阶段接入。
 */

export type VoiceActivityPhase = "calibrating" | "silence" | "speech";

export interface VoiceActivityDetectorOptions {
  /** 环境噪声校准时长，默认 700ms。 */
  calibrationDurationMs?: number;
  /** 低于该 RMS 时仍视为静音，默认 0.012。 */
  minimumSpeechRms?: number;
  /** 开始说话阈值相对环境噪声底的倍数，默认 2.8。 */
  noiseMultiplier?: number;
  /** 结束说话阈值相对开始阈值的比例，默认 0.65。 */
  endThresholdRatio?: number;
  /** 连续静音多久后判定一句话结束，默认 650ms。 */
  silenceDurationMs?: number;
  /** 有效语音最短时长，默认 250ms。 */
  minimumSpeechDurationMs?: number;
  /** 连续多少帧超过阈值才确认开始说话，默认 2 帧。 */
  startConfirmationFrames?: number;
  /** Sherpa 确认过人声后，连续无语音证据多久才结束一句话，默认 2200ms。 */
  confirmedSpeechSilenceDurationMs?: number;
  /** Sherpa 从未确认人声的候选噪声，最长等待多久后结束，默认 650ms。 */
  unconfirmedSpeechSilenceDurationMs?: number;
  /** 环境噪声底平滑系数，默认 0.04。 */
  noiseAdaptationRate?: number;
}

export interface VoiceActivityFrameResult {
  phase: VoiceActivityPhase;
  rms: number;
  noiseFloor: number;
  startThreshold: number;
  endThreshold: number;
  speechStarted: boolean;
  speechEnded: boolean;
  /** speechEnded 时表示本段是否达到最短语音时长。 */
  accepted: boolean;
  speechDurationMs: number;
}

const DEFAULTS: Required<VoiceActivityDetectorOptions> = {
  calibrationDurationMs: 700,
  minimumSpeechRms: 0.012,
  noiseMultiplier: 2.8,
  endThresholdRatio: 0.65,
  silenceDurationMs: 650,
  minimumSpeechDurationMs: 250,
  startConfirmationFrames: 2,
  confirmedSpeechSilenceDurationMs: 2200,
  unconfirmedSpeechSilenceDurationMs: 650,
  noiseAdaptationRate: 0.04,
};

export class VoiceActivityDetector {
  private readonly options: Required<VoiceActivityDetectorOptions>;
  private phase: VoiceActivityPhase = "calibrating";
  private calibrationStartedAt: number | null = null;
  private readonly calibrationLevels: number[] = [];
  private noiseFloor = 0.003;
  private consecutiveSpeechFrames = 0;
  private speechStartedAt: number | null = null;
  private silenceStartedAt: number | null = null;
  private speechEvidenceEndpointing = false;
  private speechEvidenceSeen = false;

  constructor(options: VoiceActivityDetectorOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.validateOptions();
  }

  get currentPhase(): VoiceActivityPhase {
    return this.phase;
  }

  get currentNoiseFloor(): number {
    return this.noiseFloor;
  }

  /** Enable endpointing based on local Sherpa speech evidence instead of raw RMS activity. */
  setSpeechEvidenceEndpointing(enabled: boolean): void {
    if (this.speechEvidenceEndpointing === enabled) return;
    this.speechEvidenceEndpointing = enabled;
    this.speechEvidenceSeen = false;
    this.silenceStartedAt = null;
  }

  /** Called after each microphone frame has been evaluated by the local Sherpa gate. */
  updateSpeechEvidence(speechActive: boolean, timestampMs: number): void {
    if (!this.speechEvidenceEndpointing || this.phase !== "speech") return;

    if (speechActive) {
      this.speechEvidenceSeen = true;
      this.silenceStartedAt = null;
    } else if (this.silenceStartedAt === null) {
      this.silenceStartedAt = timestampMs;
    }
  }

  /**
   * 输入一帧单声道 Float32 PCM 样本。
   * timestampMs 应使用同一单调时钟（例如 performance.now()）。
   */
  processFrame(
    samples: Float32Array,
    timestampMs: number,
  ): VoiceActivityFrameResult {
    const rms = this.calculateRms(samples);

    if (this.calibrationStartedAt === null) {
      this.calibrationStartedAt = timestampMs;
    }

    if (this.phase === "calibrating") {
      this.calibrationLevels.push(rms);

      if (timestampMs - this.calibrationStartedAt >= this.options.calibrationDurationMs) {
        this.finishCalibration();
      }

      return this.createResult(rms, false, false, false, 0);
    }

    const startThreshold = this.getStartThreshold();
    const endThreshold = startThreshold * this.options.endThresholdRatio;

    if (this.phase === "silence") {
      if (rms >= startThreshold) {
        this.consecutiveSpeechFrames += 1;

        if (this.consecutiveSpeechFrames >= this.options.startConfirmationFrames) {
          this.phase = "speech";
          this.speechStartedAt = timestampMs;
          this.silenceStartedAt = null;
          this.consecutiveSpeechFrames = 0;
          return this.createResult(rms, true, false, false, 0);
        }
      } else {
        this.consecutiveSpeechFrames = 0;
        this.adaptNoiseFloor(rms);
      }

      return this.createResult(rms, false, false, false, 0);
    }

    if (this.speechEvidenceEndpointing) {
      const endpointSilenceMs = this.speechEvidenceSeen
        ? this.options.confirmedSpeechSilenceDurationMs
        : this.options.unconfirmedSpeechSilenceDurationMs;

      if (
        this.silenceStartedAt !== null
        && timestampMs - this.silenceStartedAt >= endpointSilenceMs
      ) {
        const durationMs = this.speechStartedAt === null
          ? 0
          : Math.max(0, timestampMs - this.speechStartedAt);
        const accepted = durationMs >= this.options.minimumSpeechDurationMs;

        this.phase = "silence";
        this.speechStartedAt = null;
        this.silenceStartedAt = null;
        this.consecutiveSpeechFrames = 0;
        this.speechEvidenceSeen = false;
        this.adaptNoiseFloor(rms);

        return this.createResult(rms, false, true, accepted, durationMs);
      }

      return this.createResult(rms, false, false, false, this.getSpeechDuration(timestampMs));
    }

    if (rms < endThreshold) {
      if (this.silenceStartedAt === null) {
        this.silenceStartedAt = timestampMs;
      }

      if (timestampMs - this.silenceStartedAt >= this.options.silenceDurationMs) {
        const durationMs = this.speechStartedAt === null
          ? 0
          : Math.max(0, this.silenceStartedAt - this.speechStartedAt);
        const accepted = durationMs >= this.options.minimumSpeechDurationMs;

        this.phase = "silence";
        this.speechStartedAt = null;
        this.silenceStartedAt = null;
        this.consecutiveSpeechFrames = 0;
        this.adaptNoiseFloor(rms);

        return this.createResult(rms, false, true, accepted, durationMs);
      }
    } else {
      this.silenceStartedAt = null;
    }

    return this.createResult(rms, false, false, false, this.getSpeechDuration(timestampMs));
  }

  /**
   * 重置检测器。
   * 默认重新校准；TTS 打断后可保留已有噪声底并立即进入静音检测，
   * 避免用户刚唤醒桂芬儿就说指令时，被校准阶段吞掉开头。
   */
  reset(options: { recalibrate?: boolean } = {}): void {
    const recalibrate = options.recalibrate ?? true;
    this.phase = recalibrate ? "calibrating" : "silence";
    this.calibrationStartedAt = null;
    this.calibrationLevels.length = 0;
    if (recalibrate) this.noiseFloor = 0.003;
    this.consecutiveSpeechFrames = 0;
    this.speechStartedAt = null;
    this.silenceStartedAt = null;
    this.speechEvidenceSeen = false;
  }

  private calculateRms(samples: Float32Array): number {
    if (samples.length === 0) return 0;

    let sumSquares = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const sample = samples[i] ?? 0;
      sumSquares += sample * sample;
    }

    return Math.sqrt(sumSquares / samples.length);
  }

  private finishCalibration(): void {
    if (this.calibrationLevels.length > 0) {
      const sorted = [...this.calibrationLevels].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      this.noiseFloor = sorted.length % 2 === 0
        ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
        : sorted[middle] ?? 0;
    }

    this.phase = "silence";
    this.calibrationLevels.length = 0;
  }

  private getStartThreshold(): number {
    return Math.max(
      this.options.minimumSpeechRms,
      this.noiseFloor * this.options.noiseMultiplier,
    );
  }

  private adaptNoiseFloor(rms: number): void {
    const rate = this.options.noiseAdaptationRate;
    this.noiseFloor = Math.max(
      0.0001,
      this.noiseFloor * (1 - rate) + rms * rate,
    );
  }

  private getSpeechDuration(timestampMs: number): number {
    if (this.speechStartedAt === null) return 0;
    return Math.max(0, timestampMs - this.speechStartedAt);
  }

  private createResult(
    rms: number,
    speechStarted: boolean,
    speechEnded: boolean,
    accepted: boolean,
    speechDurationMs: number,
  ): VoiceActivityFrameResult {
    const startThreshold = this.getStartThreshold();

    return {
      phase: this.phase,
      rms,
      noiseFloor: this.noiseFloor,
      startThreshold,
      endThreshold: startThreshold * this.options.endThresholdRatio,
      speechStarted,
      speechEnded,
      accepted,
      speechDurationMs,
    };
  }

  private validateOptions(): void {
    const positiveValues: (keyof VoiceActivityDetectorOptions)[] = [
      "calibrationDurationMs",
      "minimumSpeechRms",
      "noiseMultiplier",
      "silenceDurationMs",
      "minimumSpeechDurationMs",
      "startConfirmationFrames",
      "confirmedSpeechSilenceDurationMs",
      "unconfirmedSpeechSilenceDurationMs",
    ];

    for (const key of positiveValues) {
      const value = this.options[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        throw new Error(`VAD 参数 ${key} 必须是大于 0 的有限数值`);
      }
    }

    if (this.options.endThresholdRatio <= 0 || this.options.endThresholdRatio >= 1) {
      throw new Error("VAD 参数 endThresholdRatio 必须大于 0 且小于 1");
    }

    if (this.options.noiseAdaptationRate <= 0 || this.options.noiseAdaptationRate > 1) {
      throw new Error("VAD 参数 noiseAdaptationRate 必须在 0 到 1 之间");
    }
  }
}
