import type { AudioInputDiagnostics } from "../../core/AudioInputCapability.ts";
import type { AudioInputProcessingOptions } from "../../core/AudioInputCapability.ts";
import { calculateRmsDbfs } from "../../services/audio/AudioLevelDiagnostics.ts";

export interface BrowserAudioDiagnosticsState {
  microphoneInputLevelDbfs: number | null;
  prePlaybackLevelDbfs: number | null;
  playbackInputLevelDbfs: number | null;
  microphoneProcessingStatus: string;
  /** UI projection of the browser-reported AEC setting; null means unknown. */
  aecDiagnosticEnabled: boolean | null;
  /** UI projection of the private reconfiguration guard. */
  aecDiagnosticBusy: boolean;
  aecDiagnosticSampleRate: number | null;
  aecDiagnosticStatus: string;
}

export interface BrowserAudioDiagnosticsDependencies {
  audioInput: {
    getDiagnostics(): AudioInputDiagnostics | null;
  };
  listening: {
    reconfigureAudioProcessing(options: AudioInputProcessingOptions): Promise<void>;
  };
  wakeWord: {
    flush(): Promise<void>;
  };
}

/**
 * Browser-only microphone diagnostics. It measures the processed input signal
 * locally and coordinates AEC constraint changes; it never stores or uploads PCM.
 */
export class BrowserAudioDiagnostics {
  private baselinePower = 0;
  private playbackPowerSum = 0;
  private playbackSampleCount = 0;
  private busy = false;
  private readonly state: BrowserAudioDiagnosticsState;
  private readonly dependencies: BrowserAudioDiagnosticsDependencies;

  constructor(state: BrowserAudioDiagnosticsState, dependencies: BrowserAudioDiagnosticsDependencies) {
    this.state = state;
    this.dependencies = dependencies;
  }

  observeFrame(samples: Float32Array, playbackActive: boolean): void {
    const frameDbfs = calculateRmsDbfs(samples);
    const framePower = Math.pow(10, frameDbfs / 10);
    this.state.microphoneInputLevelDbfs = frameDbfs;

    if (playbackActive) {
      this.playbackPowerSum += framePower * samples.length;
      this.playbackSampleCount += samples.length;
    } else {
      this.baselinePower = this.baselinePower === 0
        ? framePower
        : this.baselinePower * 0.95 + framePower * 0.05;
    }
  }

  beginPlayback(): void {
    this.state.prePlaybackLevelDbfs = this.baselinePower > 0
      ? 10 * Math.log10(Math.max(this.baselinePower, 1e-10))
      : null;
    this.state.playbackInputLevelDbfs = null;
    this.playbackPowerSum = 0;
    this.playbackSampleCount = 0;
  }

  endPlayback(): void {
    if (this.playbackSampleCount === 0) return;
    this.state.playbackInputLevelDbfs = 10 * Math.log10(
      Math.max(this.playbackPowerSum / this.playbackSampleCount, 1e-10),
    );
  }

  refreshMicrophoneSettings(): void {
    const actual = this.dependencies.audioInput.getDiagnostics();
    this.state.microphoneProcessingStatus = actual
      ? `浏览器实际音频设置：AEC ${this.formatSetting(actual.echoCancellation)}；降噪 ${this.formatSetting(actual.noiseSuppression)}；自动增益 ${this.formatSetting(actual.autoGainControl)}`
      : "浏览器未提供麦克风音频处理状态";
    this.state.aecDiagnosticEnabled = actual?.echoCancellation ?? null;
    this.state.aecDiagnosticSampleRate = actual?.sampleRate ?? null;
    this.state.aecDiagnosticStatus = actual?.echoCancellation === undefined
      ? "AEC 对照：浏览器未报告实际状态"
      : actual.sampleRate === undefined
        ? "AEC 对照：浏览器未报告采样率，无法确保时间线一致"
        : `AEC 对照：${actual.echoCancellation ? "开启" : "关闭"}；采样率 ${actual.sampleRate} Hz`;
  }

  async toggleAec(speaking: boolean, playbackActive: boolean): Promise<void> {
    if (this.busy) return;
    if (speaking || playbackActive) {
      this.state.aecDiagnosticStatus = "请等桂芬儿播报结束后再切换 AEC";
      return;
    }

    const current = this.dependencies.audioInput.getDiagnostics();
    if (!current || current.echoCancellation === undefined) {
      this.state.aecDiagnosticEnabled = null;
      this.state.aecDiagnosticStatus = "浏览器未报告当前 AEC 状态，无法可靠切换或比较";
      return;
    }

    const requestedEchoCancellation = !current.echoCancellation;
    this.busy = true;
    this.state.aecDiagnosticBusy = true;
    this.state.aecDiagnosticStatus = "正在重新申请麦克风音轨……";
    try {
      await this.dependencies.wakeWord.flush();
      await this.dependencies.listening.reconfigureAudioProcessing({
        echoCancellation: requestedEchoCancellation,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: current.sampleRate,
      });
      await this.dependencies.wakeWord.flush();

      const actual = this.dependencies.audioInput.getDiagnostics();
      if (!actual) throw new Error("新麦克风音轨未能读取实际设置");

      this.state.microphoneProcessingStatus = `浏览器实际音频设置：AEC ${this.formatSetting(actual.echoCancellation)}；降噪 ${this.formatSetting(actual.noiseSuppression)}；自动增益 ${this.formatSetting(actual.autoGainControl)}`;
      this.state.aecDiagnosticEnabled = actual.echoCancellation ?? null;

      const processingStable = actual.noiseSuppression === true
        && actual.autoGainControl === true
        && current.sampleRate !== undefined
        && actual.sampleRate === current.sampleRate;
      if (actual.echoCancellation === undefined) {
        this.state.aecDiagnosticStatus = "AEC 对照：浏览器未报告实际状态，本轮结果不能用于比较";
      } else if (actual.echoCancellation !== requestedEchoCancellation || !processingStable) {
        this.state.aecDiagnosticStatus = "本次音轨设置与对照条件不一致（AEC 未按请求切换、降噪/自动增益变化或采样率变化）；本轮不能作为有效对照";
      } else {
        this.state.aecDiagnosticStatus = `AEC 已确认${actual.echoCancellation ? "开启" : "关闭"}；降噪与自动增益均确认开启`;
      }

      this.baselinePower = 0;
      this.state.prePlaybackLevelDbfs = null;
      this.state.playbackInputLevelDbfs = null;
    } catch (error) {
      this.state.aecDiagnosticStatus = error instanceof Error
        ? `AEC 切换失败：${error.message}`
        : "AEC 切换失败";
    } finally {
      this.busy = false;
      this.state.aecDiagnosticBusy = false;
    }
  }

  private formatSetting(value: boolean | undefined): string {
    if (value === true) return "开启";
    if (value === false) return "关闭";
    return "浏览器未报告";
  }
}
