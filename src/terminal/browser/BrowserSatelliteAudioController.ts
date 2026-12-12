import type { TerminalCapabilities } from "../../core/TerminalCapabilities";
import type { SpeechInteractionCallbacks } from "../../interaction/SpeechInteraction";
import type { ContinuousListeningCallbacks, ContinuousListeningOptions } from "../../services/vad/ContinuousListeningService";
import type { BrowserTerminalOptions } from "./createBrowserTerminalCapabilities";
import type { WakeWordProvider, WakeWordProviderCallbacks, WakeWordProviderFactory, WakeWordProviderState, SpeechPresenceGate } from "../../core/AudioDetectionProviders.ts";
import { createASRManager } from "../../services/asr/createASRManager";
import { SpeechInteraction, type SpeechInteractionState } from "../../interaction/SpeechInteraction";
import { WakeWordSessionCoordinator } from "../../interaction/WakeWordSessionCoordinator";
import { ContinuousListeningService, type ContinuousListeningState } from "../../services/vad/ContinuousListeningService";
import { BrowserAudioDiagnostics } from "./BrowserAudioDiagnostics";
import { BrowserPlaybackInterruptionCoordinator } from "./BrowserPlaybackInterruptionCoordinator";
import { createBrowserWakeWordProvider } from "./providers/createBrowserWakeWordProvider";
import { createBrowserSpeechPresenceGate } from "./providers/createBrowserSpeechPresenceGate";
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
  wakeWordState: WakeWordProviderState;
  wakeWordDetected: boolean;
}

export type BrowserSpeechInteractionPort = Pick<SpeechInteraction, "setState" | "recognize">;
export type BrowserContinuousListeningPort = Pick<ContinuousListeningService, "isActive" | "currentState" | "setConversationSessionActive" | "start" | "stop" | "suspend" | "resume" | "dispose" | "reconfigureAudioProcessing">;
export type BrowserWakeWordSessionPort = Pick<WakeWordSessionCoordinator, "start" | "markAssistantActivity" | "handleWakeWordState" | "handleWake" | "handleSpeechStarted" | "handleSpeechSegment" | "cancelPendingWakeAcknowledgement" | "dispose">;

export interface BrowserSatelliteAudioDependencies {
  createTerminal?(options: BrowserTerminalOptions): TerminalCapabilities;
  createSpeechInteraction?(callbacks: SpeechInteractionCallbacks): BrowserSpeechInteractionPort;
  createContinuousListening?(callbacks: ContinuousListeningCallbacks, options: ContinuousListeningOptions): BrowserContinuousListeningPort;
  createSessionCoordinator?(...args: ConstructorParameters<typeof WakeWordSessionCoordinator>): BrowserWakeWordSessionPort;
  createWakeWordProvider?: WakeWordProviderFactory;
  createSpeechPresenceGate?(): SpeechPresenceGate;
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
  private readonly state: BrowserSatelliteAudioState;
  private readonly callbacks: BrowserSatelliteAudioCallbacks;
  private readonly audioDiagnostics: BrowserAudioDiagnostics;
  private readonly playbackInterruption: BrowserPlaybackInterruptionCoordinator;
  private readonly speechInteraction: BrowserSpeechInteractionPort;
  private readonly wakeWord: WakeWordProvider;
  private readonly continuousListening: BrowserContinuousListeningPort;
  private readonly terminal: TerminalCapabilities;
  private readonly sessionCoordinator: WakeWordSessionCoordinator;
  private disposed = false;

  constructor(
    state: BrowserSatelliteAudioState,
    callbacks: BrowserSatelliteAudioCallbacks,
    dependencies: BrowserSatelliteAudioDependencies = {},
  ) {
    this.state = state;
    this.callbacks = callbacks;
    this.terminal = (dependencies.createTerminal ?? createBrowserTerminalCapabilities)({
      speechCallbacks: {
        onStatus: (message) => { this.state.voiceStatus = message; },
        onEnabled: (value) => { this.state.voiceEnabled = value; },
        onSpeaking: (value) => {
          this.state.speaking = value;
          if (!value) this.sessionCoordinator?.markAssistantActivity();
        },
        onPlayback: (value) => this.handlePlaybackState(value),
      },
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

    this.playbackInterruption = new BrowserPlaybackInterruptionCoordinator(
      this.state,
      () => this.terminal.speech.interrupt(),
    );
    this.speechInteraction = (dependencies.createSpeechInteraction ?? ((callbacks) => new SpeechInteraction(createASRManager(), callbacks)))({
      onStateChange: (value) => { this.state.speechState = value; },
      onProcessingChange: (value) => { this.state.asrProcessing = value; },
      onStatus: (message) => { this.state.microphoneStatus = message; },
    });

    const wakeWordCallbacks: WakeWordProviderCallbacks = {
      onStateChange: (value) => {
        this.state.wakeWordState = value;
        if (value === "disabled") this.sessionCoordinator?.handleWakeWordState(value);
      },
      onWake: () => this.sessionCoordinator?.handleWake(),
      onError: (error) => {
        console.error("本地唤醒词识别失败：", error);
        this.state.continuousListeningStatus = error instanceof Error ? error.message : "本地唤醒词识别失败";
      },
    };
    this.wakeWord = (dependencies.createWakeWordProvider ?? createBrowserWakeWordProvider)(wakeWordCallbacks);

    this.continuousListening = (dependencies.createContinuousListening ?? ((callbacks, options) => new ContinuousListeningService(callbacks, options)))({
      onStateChange: (value) => {
        this.state.continuousListeningState = value;
        this.state.continuousListeningEnabled = value !== "stopped";
        if (value === "stopped") this.playbackInterruption.reset();
        if (value === "speech") this.sessionCoordinator?.handleSpeechStarted();
      },
      onStatus: (message) => { this.state.continuousListeningStatus = message; },
      onPlaybackSpeechPresence: (observation) => this.playbackInterruption.observePresence(observation),
      onPlaybackSpeechStart: () => this.playbackInterruption.handleSpeechStart(),
      onPlaybackSpeechSegment: (audio, durationMs) => this.playbackInterruption.handleCapturedSegment(audio, durationMs),
      onPlaybackSpeechCaptureFinished: (captured) => this.playbackInterruption.handleCaptureFinished(captured),
      onAudioFrame: (samples, sampleRate) => {
        this.wakeWord.feedAudio(samples, sampleRate);
        this.audioDiagnostics.observeFrame(samples, this.state.playbackActive);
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
      onInputStateChange: (change) => {
        if (change.message) this.state.continuousListeningStatus = change.message;
      },
    }, {
      audioInput: this.terminal.audioInput,
      speechPresenceGate: (dependencies.createSpeechPresenceGate ?? createBrowserSpeechPresenceGate)(),
    });

    this.audioDiagnostics = new BrowserAudioDiagnostics(this.state, {
      audioInput: this.terminal.audioInput,
      listening: this.continuousListening,
      wakeWord: this.wakeWord,
    });



    this.sessionCoordinator = (dependencies.createSessionCoordinator ?? ((...args) => new WakeWordSessionCoordinator(...args)))(
      this.wakeWord,
      this.continuousListening,
      this.speechInteraction,
      {
        isBusy: () => this.callbacks.isMessageSending()
          || this.state.speaking
          || this.state.asrProcessing
          || this.playbackInterruption.isInterrupting,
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
        this.audioDiagnostics.refreshMicrophoneSettings();
        if (this.state.speaking) await this.continuousListening.suspend();
      }
    } catch (error) {
      if (!this.continuousListening.isActive && this.wakeWord.currentState !== "error") this.wakeWord.stop();
      this.state.continuousListeningStatus = error instanceof Error ? error.message : "无法切换自主监听";
    }
  }

  async toggleAecDiagnostic(): Promise<void> {
    await this.audioDiagnostics.toggleAec(this.state.speaking, this.state.playbackActive);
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

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionCoordinator.dispose();
    try {
      await Promise.all([
        this.continuousListening.dispose(),
        this.wakeWord.dispose(),
      ]);
    } finally {
      await this.terminal.dispose();
    }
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
      this.audioDiagnostics.beginPlayback();
    } else if (!value && this.state.playbackActive) {
      this.audioDiagnostics.endPlayback();
    }

    this.state.playbackActive = value;
    if (value) {
      void this.continuousListening.suspend().catch((error) => {
        console.error("播报期间暂停监听失败：", error);
      });
    } else if (!this.playbackInterruption.isInterrupting) {
      void this.continuousListening.resume().catch((error) => {
        console.error("播报结束后恢复监听失败：", error);
      });
    }
  }
}