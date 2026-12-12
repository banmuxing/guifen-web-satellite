import type { TerminalCapabilities } from "../../core/TerminalCapabilities";
import { createASRManager } from "../../services/asr/createASRManager";
import { SpeechInteraction, type SpeechInteractionState } from "../../interaction/SpeechInteraction";
import { WakeWordSessionCoordinator } from "../../interaction/WakeWordSessionCoordinator";
import { ContinuousListeningService, type ContinuousListeningState } from "../../services/vad/ContinuousListeningService";
import { BrowserMicrophoneSession } from "../../services/audio/BrowserMicrophoneSession";
import { calculateRmsDbfs } from "../../services/audio/AudioLevelDiagnostics";
import { WakeWordService, type WakeWordState } from "../../services/wake-word/WakeWordService";
import { createBrowserTerminalCapabilities } from "./createBrowserTerminalCapabilities";

export interface BrowserSatelliteAudioState {
  voiceEnabled: boolean;
  voiceStatus: string;
  speaking: boolean;
  playbackActive: boolean;
  microphoneRecording: boolean;
  microphoneStatus: string;
  asrProcessing: boolean;
  speechState: SpeechInteractionState;
  lastRecordingBytes: number;
  lastRecordingDurationMs: number;
  lastRecordingAudio: Blob | null;
  lastRecordingMimeType: string;
  lastRecordingSource: "manual" | "playback-interruption" | null;
  recordingPlaying: boolean;
  continuousListeningEnabled: boolean;
  continuousListeningState: ContinuousListeningState;
  continuousListeningStatus: string;
  microphoneProcessingStatus: string;
  microphoneInputLevelDbfs: number | null;
  prePlaybackLevelDbfs: number | null;
  playbackInputLevelDbfs: number | null;
  playbackSpeechCandidateCount: number;
  playbackSpeechConfirmedCount: number;
  playbackSpeechPresenceStatus: string;
  aecDiagnosticEnabled: boolean;
  aecDiagnosticBusy: boolean;
  aecDiagnosticSampleRate: number | null;
  aecDiagnosticStatus: string;
  continuousLastSegmentDurationMs: number;
  wakeWordState: WakeWordState;
  wakeWordDetected: boolean;
}

export interface BrowserSatelliteAudioCallbacks {
  isBackendConnected(): boolean;
  isMessageSending(): boolean;
  onRecognizedText(text: string): Promise<void>;
  onWakeAcknowledgementDue(): void;
}

export function createBrowserSatelliteAudioState(): BrowserSatelliteAudioState {
  return {
    voiceEnabled: false,
    voiceStatus: "语音尚未开启",
    speaking: false,
    playbackActive: false,
    microphoneRecording: false,
    microphoneStatus: "麦克风尚未开启",
    asrProcessing: false,
    speechState: "idle",
    lastRecordingBytes: 0,
    lastRecordingDurationMs: 0,
    lastRecordingAudio: null,
    lastRecordingMimeType: "",
    lastRecordingSource: null,
    recordingPlaying: false,
    continuousListeningEnabled: false,
    continuousListeningState: "stopped",
    continuousListeningStatus: "自主监听尚未开启",
    microphoneProcessingStatus: "麦克风音频处理状态尚未读取",
    microphoneInputLevelDbfs: null,
    prePlaybackLevelDbfs: null,
    playbackInputLevelDbfs: null,
    playbackSpeechCandidateCount: 0,
    playbackSpeechConfirmedCount: 0,
    playbackSpeechPresenceStatus: "播报期间尚无人声检测结果",
    aecDiagnosticEnabled: true,
    aecDiagnosticBusy: false,
    aecDiagnosticSampleRate: null,
    aecDiagnosticStatus: "AEC 对照：开启；降噪与自动增益保持开启",
    continuousLastSegmentDurationMs: 0,
    wakeWordState: "disabled",
    wakeWordDetected: false,
  };
}

/**
 * Browser-side audio runtime. It owns platform services and coordinates them,
 * while the Vue page only renders its observable state and forwards user actions.
 * Backend communication is injected and remains outside this controller.
 */
export class BrowserSatelliteAudioController {
  private readonly microphoneSession: BrowserMicrophoneSession;
  private readonly speechInteraction: SpeechInteraction;
  private readonly wakeWord: WakeWordService;
  private readonly continuousListening: ContinuousListeningService;
  private readonly terminal: TerminalCapabilities;
  private readonly sessionCoordinator: WakeWordSessionCoordinator;
  private baselinePower = 0;
  private playbackPowerSum = 0;
  private playbackSampleCount = 0;
  private playbackInterruptionInProgress = false;
  private disposed = false;

  constructor(
    private readonly state: BrowserSatelliteAudioState,
    private readonly callbacks: BrowserSatelliteAudioCallbacks,
  ) {
    this.microphoneSession = new BrowserMicrophoneSession();
    this.speechInteraction = new SpeechInteraction(createASRManager(), {
      onStateChange: (value) => { this.state.speechState = value; },
      onProcessingChange: (value) => { this.state.asrProcessing = value; },
      onStatus: (message) => { this.state.microphoneStatus = message; },
    });

    this.wakeWord = new WakeWordService({
      onStateChange: (value) => {
        this.state.wakeWordState = value;
        if (value === "disabled") this.sessionCoordinator?.handleWakeWordState(value);
      },
      onWake: () => this.sessionCoordinator?.handleWake(),
      onError: (error) => {
        console.error("本地唤醒词识别失败：", error);
        this.state.continuousListeningStatus = error instanceof Error ? error.message : "本地唤醒词识别失败";
      },
    });

    this.continuousListening = new ContinuousListeningService({
      onStateChange: (value) => {
        this.state.continuousListeningState = value;
        this.state.continuousListeningEnabled = value !== "stopped";
        if (value === "stopped") this.playbackInterruptionInProgress = false;
        if (value === "speech") this.sessionCoordinator?.handleSpeechStarted();
      },
      onStatus: (message) => { this.state.continuousListeningStatus = message; },
      onPlaybackSpeechPresence: (observation) => {
        if (observation.candidateAccepted) this.state.playbackSpeechCandidateCount += 1;
        if (observation.speechDetected) this.state.playbackSpeechConfirmedCount += 1;
        this.state.playbackSpeechPresenceStatus = observation.speechDetected
          ? `Sherpa 检测到语音活动（${(observation.durationMs / 1000).toFixed(1)} 秒）；可能来自用户，也可能是扬声器回灌`
          : `检测到候选声音（${(observation.durationMs / 1000).toFixed(1)} 秒），未通过 Sherpa 人声确认`;
      },
      onPlaybackSpeechStart: () => {
        if (this.playbackInterruptionInProgress) return;
        this.playbackInterruptionInProgress = true;
        this.state.continuousListeningStatus = "检测到播报期间的人声，正在停止桂芬儿播报并保留插话音频";
        this.terminal.speech.interrupt();
      },
      onPlaybackSpeechSegment: (audio, durationMs) => {
        this.state.lastRecordingAudio = audio;
        this.state.lastRecordingDurationMs = durationMs;
        this.state.lastRecordingBytes = audio.size;
        this.state.lastRecordingMimeType = audio.type || "audio/wav";
        this.state.lastRecordingSource = "playback-interruption";
        this.state.microphoneStatus = "播报期间的插话音频已保留在本地；未通过唤醒授权不会上传 ASR";
      },
      onPlaybackSpeechCaptureFinished: (captured) => {
        this.playbackInterruptionInProgress = false;
        this.state.continuousListeningStatus = captured
          ? "已停止播报并保留你的插话音频；当前仍按唤醒授权规则决定是否进入 ASR"
          : "播报已停止，但本段未形成有效音频；已恢复自主监听";
      },
      onAudioFrame: (samples, sampleRate) => {
        this.wakeWord.feedAudio(samples, sampleRate);
        const frameDbfs = calculateRmsDbfs(samples);
        const framePower = Math.pow(10, frameDbfs / 10);
        this.state.microphoneInputLevelDbfs = frameDbfs;
        if (this.state.playbackActive) {
          this.playbackPowerSum += framePower * samples.length;
          this.playbackSampleCount += samples.length;
        } else {
          this.baselinePower = this.baselinePower === 0
            ? framePower
            : this.baselinePower * 0.95 + framePower * 0.05;
        }
      },
      onSegment: async (audio, durationMs, segmentStartedAt, speechPresenceConfirmed, segmentAudioStartSample) => {
        await this.sessionCoordinator.handleSpeechSegment(
          audio,
          durationMs,
          segmentStartedAt,
          speechPresenceConfirmed,
          segmentAudioStartSample,
        );
      },
      onError: (error) => {
        this.state.continuousListeningStatus = error instanceof Error ? error.message : "自主监听发生错误";
        console.error("自主监听失败：", error);
      },
    }, { microphoneSession: this.microphoneSession });

    this.terminal = createBrowserTerminalCapabilities({
      speechCallbacks: {
        onStatus: (message) => { this.state.voiceStatus = message; },
        onEnabled: (value) => { this.state.voiceEnabled = value; },
        onSpeaking: (value) => {
          this.state.speaking = value;
          if (!value) this.sessionCoordinator?.markAssistantActivity();
        },
        onPlayback: (value) => this.handlePlaybackState(value),
      },
      microphoneSession: this.microphoneSession,
      listeningCallbacks: {
        onStatus: (message) => { this.state.microphoneStatus = message; },
        onRecording: (value) => {
          this.state.microphoneRecording = value;
          this.speechInteraction.setState(value ? "recording" : "idle");
        },
        onPlayback: (value) => { this.state.recordingPlaying = value; },
        onAudioCaptured: (audio, durationMs) => {
          this.state.lastRecordingAudio = audio;
          this.state.lastRecordingDurationMs = durationMs;
          this.state.lastRecordingBytes = audio.size;
          this.state.lastRecordingMimeType = audio.type || "未知";
          this.state.lastRecordingSource = "manual";
        },
        onError: (error) => {
          this.speechInteraction.setState("error");
          console.error("麦克风采集失败：", error);
        },
      },
    });

    this.sessionCoordinator = new WakeWordSessionCoordinator(
      this.wakeWord,
      this.continuousListening,
      this.speechInteraction,
      {
        isBusy: () => this.callbacks.isMessageSending()
          || this.state.speaking
          || this.state.asrProcessing
          || this.playbackInterruptionInProgress,
        isConnected: () => this.callbacks.isBackendConnected(),
        isSpeaking: () => this.state.speaking,
        interruptPlayback: () => this.terminal.speech.interrupt(),
        sendRecognizedText: (text) => this.callbacks.onRecognizedText(text),
        onWakeDetected: () => { this.state.wakeWordDetected = true; },
        onWakeWordDisabled: () => { this.state.wakeWordDetected = false; },
        onWakeAcknowledgementDue: () => this.callbacks.onWakeAcknowledgementDue(),
        onContinuousStatus: (message) => { this.state.continuousListeningStatus = message; },
        onSessionExpired: () => {
          this.state.wakeWordDetected = false;
          this.state.continuousListeningStatus = "30 秒没有有效人声交流，已回到待机；再次说“桂芬儿”即可唤醒";
        },
        onError: (error) => { console.error("唤醒会话协调失败：", error); },
      },
    );
  }

  start(): void {
    if (!this.disposed) this.sessionCoordinator.start();
  }

  setSpeechState(state: SpeechInteractionState): void {
    this.speechInteraction.setState(state);
  }

  markAssistantActivity(): void {
    this.sessionCoordinator.markAssistantActivity();
  }

  speak(text: string): void {
    this.terminal.speech.speak(text);
  }

  toggleVoice(): void {
    this.terminal.speech.toggle();
  }

  async toggleMicrophone(): Promise<void> {
    try {
      if (this.state.microphoneRecording) {
        const audio = await this.terminal.listening.stopRecording();
        if (audio) await this.transcribeAudio(audio, this.state.lastRecordingDurationMs);
      } else {
        this.state.lastRecordingBytes = 0;
        this.state.lastRecordingDurationMs = 0;
        this.state.lastRecordingAudio = null;
        this.state.lastRecordingMimeType = "";
        this.state.lastRecordingSource = "manual";
        await this.terminal.listening.startRecording();
      }
    } catch (error) {
      this.state.microphoneStatus = error instanceof Error ? error.message : "麦克风启动失败";
    }
  }

  async toggleContinuousListening(): Promise<void> {
    try {
      if (this.continuousListening.isActive) {
        await this.continuousListening.stop();
        this.state.microphoneProcessingStatus = "麦克风音频处理状态未读取（监听已关闭）";
        this.wakeWord.stop();
      } else {
        if (this.state.microphoneRecording) {
          this.state.continuousListeningStatus = "请先停止手动录音，再开启自主监听";
          return;
        }
        await this.wakeWord.start();
        await this.continuousListening.start();
        const audioSettings = this.microphoneSession.getAudioTrackDiagnostics();
        this.state.microphoneProcessingStatus = audioSettings
          ? `浏览器实际音频设置：AEC ${this.formatProcessingSetting(audioSettings.echoCancellation)}；降噪 ${this.formatProcessingSetting(audioSettings.noiseSuppression)}；自动增益 ${this.formatProcessingSetting(audioSettings.autoGainControl)}`
          : "浏览器未提供麦克风音频处理状态";
        this.state.aecDiagnosticEnabled = audioSettings?.echoCancellation ?? true;
        this.state.aecDiagnosticSampleRate = audioSettings?.sampleRate ?? null;
        this.state.aecDiagnosticStatus = audioSettings?.echoCancellation === undefined
          ? "AEC 对照：浏览器未报告实际状态"
          : audioSettings.sampleRate === undefined
            ? "AEC 对照：浏览器未报告采样率，无法确保时间线一致"
            : `AEC 对照：${audioSettings.echoCancellation ? "开启" : "关闭"}；采样率 ${audioSettings.sampleRate} Hz`;
        if (this.state.speaking) await this.continuousListening.suspend();
      }
    } catch (error) {
      if (!this.continuousListening.isActive && this.wakeWord.currentState !== "error") this.wakeWord.stop();
      this.state.continuousListeningStatus = error instanceof Error ? error.message : "无法切换自主监听";
    }
  }

  async toggleAecDiagnostic(): Promise<void> {
    if (!this.continuousListening.isActive || this.state.aecDiagnosticBusy) return;
    if (this.state.speaking || this.state.playbackActive) {
      this.state.aecDiagnosticStatus = "请等桂芬儿播报结束后再切换 AEC";
      return;
    }

    const requestedEchoCancellation = !this.state.aecDiagnosticEnabled;
    this.state.aecDiagnosticBusy = true;
    this.state.aecDiagnosticStatus = "正在重新申请麦克风音轨……";
    try {
      await this.wakeWord.flush();
      await this.continuousListening.reconfigureAudioProcessing({
        echoCancellation: requestedEchoCancellation,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: this.state.aecDiagnosticSampleRate ?? undefined,
      });
      await this.wakeWord.flush();
      const actual = this.microphoneSession.getAudioTrackDiagnostics();
      if (!actual) throw new Error("新麦克风音轨未能读取实际设置");

      this.state.microphoneProcessingStatus = `浏览器实际音频设置：AEC ${this.formatProcessingSetting(actual.echoCancellation)}；降噪 ${this.formatProcessingSetting(actual.noiseSuppression)}；自动增益 ${this.formatProcessingSetting(actual.autoGainControl)}`;
      if (actual.echoCancellation !== undefined) this.state.aecDiagnosticEnabled = actual.echoCancellation;
      const processingStable = actual.noiseSuppression === true
        && actual.autoGainControl === true
        && this.state.aecDiagnosticSampleRate !== null
        && actual.sampleRate === this.state.aecDiagnosticSampleRate;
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
      this.state.aecDiagnosticStatus = error instanceof Error ? `AEC 切换失败：${error.message}` : "AEC 切换失败";
    } finally {
      this.state.aecDiagnosticBusy = false;
    }
  }

  async toggleRecordingPlayback(): Promise<void> {
    if (!this.state.lastRecordingAudio) return;
    try {
      if (this.state.recordingPlaying) {
        this.terminal.listening.stopPlayback();
        this.state.microphoneStatus = "已停止录音回放";
      } else {
        await this.terminal.listening.playRecording(this.state.lastRecordingAudio);
      }
    } catch (error) {
      this.state.microphoneStatus = error instanceof Error ? error.message : "录音回放失败";
    }
  }

  markRecordingDownloaded(): void {
    this.state.microphoneStatus = "最近一次录音已开始下载";
  }

  cancelPendingWakeAcknowledgement(): void {
    this.sessionCoordinator.cancelPendingWakeAcknowledgement();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionCoordinator.dispose();
    void this.continuousListening.dispose();
    void this.wakeWord.dispose();
    void this.terminal.dispose();
  }

  private async transcribeAudio(audio: Blob, durationMs?: number): Promise<void> {
    let result;
    try {
      result = await this.speechInteraction.recognize(audio, durationMs);
    } catch (error) {
      console.error("语音识别失败：", error);
      return;
    }
    if (result) await this.callbacks.onRecognizedText(result.text);
  }

  private handlePlaybackState(value: boolean): void {
    if (value && !this.state.playbackActive) {
      this.state.playbackSpeechCandidateCount = 0;
      this.state.playbackSpeechConfirmedCount = 0;
      this.state.playbackSpeechPresenceStatus = "正在本地观察播报期间的人声活动";
      this.state.prePlaybackLevelDbfs = this.baselinePower > 0
        ? 10 * Math.log10(Math.max(this.baselinePower, 1e-10))
        : null;
      this.state.playbackInputLevelDbfs = null;
      this.playbackPowerSum = 0;
      this.playbackSampleCount = 0;
    } else if (!value && this.state.playbackActive && this.playbackSampleCount > 0) {
      this.state.playbackInputLevelDbfs = 10 * Math.log10(
        Math.max(this.playbackPowerSum / this.playbackSampleCount, 1e-10),
      );
    }

    this.state.playbackActive = value;
    if (value) {
      void this.continuousListening.suspend().catch((error) => {
        console.error("播报期间暂停监听失败：", error);
      });
    } else if (!this.playbackInterruptionInProgress) {
      void this.continuousListening.resume().catch((error) => {
        console.error("播报结束后恢复监听失败：", error);
      });
    }
  }

  private formatProcessingSetting(value: boolean | undefined): string {
    if (value === true) return "开启";
    if (value === false) return "关闭";
    return "浏览器未报告";
  }
}
