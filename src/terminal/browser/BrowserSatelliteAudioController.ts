import type { TerminalCapabilities } from "../../core/TerminalCapabilities";
import type { AudioPayload } from "../../core/AudioPayload.ts";
import type { UserTurn, UserTurnManagerOptions } from "../../interaction/SpeechTurnContracts.ts";
import { SpeechTurnPipeline } from "../../interaction/SpeechTurnPipeline.ts";
import type { BrowserTerminalOptions } from "./createBrowserTerminalCapabilities";
import type { WakeWordProvider, WakeWordProviderCallbacks, WakeWordProviderState, SpeechPresenceGate } from "../../core/AudioDetectionProviders.ts";
import type { SpeechInteraction, SpeechInteractionState, SpeechInteractionCallbacks } from "../../interaction/SpeechInteraction";
import type { WakeWordSessionCoordinator } from "../../interaction/WakeWordSessionCoordinator";
import type { WakePhraseAudioProcessor } from "../../interaction/WakePhraseAudioProcessor";
import type { ContinuousListeningService, ContinuousListeningState, ContinuousListeningCallbacks, ContinuousListeningOptions } from "../../services/vad/ContinuousListeningService";
import type { BrowserAudioDiagnostics } from "./BrowserAudioDiagnostics";
import type { BrowserPlaybackInterruptionCoordinator } from "./BrowserPlaybackInterruptionCoordinator";
import { decidePlaybackInterruption } from "../../interaction/PlaybackInterruptionDecision.ts";

export interface BrowserSatelliteAudioState {
  voiceEnabled: boolean;
  voiceStatus: string;
  /** Vue-facing projection of SpeechOutputCapability.isSpeaking. */
  speaking: boolean;
  /** Vue-facing projection of SpeechOutputCapability.isPlaybackActive. */
  playbackActive: boolean;
  microphoneStatus: string;
  /** UI-only projection of SpeechInteraction.isProcessing; never a business decision source. */
  asrProcessing: boolean;
  speechState: SpeechInteractionState;
  lastRecordingBytes: number;
  lastRecordingDurationMs: number;
  lastRecordingAudio: AudioPayload | null;
  lastRecordingMimeType: string;
  lastRecordingSource: "manual" | "playback-interruption" | null;
  /** UI-only projection of ListeningCapability.isPlaying. */
  recordingPlaying: boolean;
  continuousListeningState: ContinuousListeningState;
  continuousListeningStatus: string;
  microphoneProcessingStatus: string;
  microphoneInputLevelDbfs: number | null;
  prePlaybackLevelDbfs: number | null;
  playbackInputLevelDbfs: number | null;
  playbackSpeechCandidateCount: number;
  playbackSpeechConfirmedCount: number;
  playbackSpeechPresenceStatus: string;
  aecDiagnosticEnabled: boolean | null;
  aecDiagnosticBusy: boolean;
  aecDiagnosticSampleRate: number | null;
  aecDiagnosticStatus: string;
  continuousLastSegmentDurationMs: number;
  wakeWordState: WakeWordProviderState;
  /** UI projection of the authorized conversation session, not a one-shot KWS event. */
  wakeSessionActive: boolean;
}

export type BrowserSpeechInteractionPort = Pick<SpeechInteraction, "setState" | "recognize" | "isProcessing">;
export type BrowserContinuousListeningPort = Pick<ContinuousListeningService, "isActive" | "currentState" | "setConversationSessionActive" | "start" | "stop" | "suspend" | "resume" | "resolvePlaybackSpeechCandidate" | "isPlaybackDecisionPending" | "resumeCaptureAfterWake" | "dispose" | "reconfigureAudioProcessing">;
export type BrowserWakeWordSessionPort = Pick<WakeWordSessionCoordinator, "start" | "markAssistantActivity" | "handleWakeWordState" | "handleWake" | "handleSpeechStarted" | "handleSpeechSegment" | "processSpeechSegment" | "cancelPendingWakeAcknowledgement" | "dispose">;
export type BrowserAudioDiagnosticsPort = Pick<BrowserAudioDiagnostics, "observeFrame" | "beginPlayback" | "endPlayback" | "refreshMicrophoneSettings" | "toggleAec">;
export type BrowserPlaybackInterruptionPort = Pick<BrowserPlaybackInterruptionCoordinator, "isInterrupting" | "observePresence" | "handleSpeechStart" | "handleCapturedSegment" | "handleCaptureFinished" | "resolveCandidate" | "duckCurrentPlayback" | "abandonCandidate" | "reset">;

export type BrowserSpeechTurnPolicy = Pick<
  UserTurnManagerOptions,
  "settlingMs" | "recognitionTimeoutMs" | "maxPendingSegments" | "scheduler"
>;

export interface BrowserSatelliteAudioDependencies {
  /** Omit until settling/timeout/capacity values are calibrated and approved. */
  speechTurnPolicy?: BrowserSpeechTurnPolicy;
  createTerminal(options: BrowserTerminalOptions): TerminalCapabilities;
  createSpeechInteraction(callbacks: SpeechInteractionCallbacks): BrowserSpeechInteractionPort;
  createContinuousListening(callbacks: ContinuousListeningCallbacks, options: ContinuousListeningOptions): BrowserContinuousListeningPort;
  createSessionCoordinator(...args: ConstructorParameters<typeof WakeWordSessionCoordinator>): BrowserWakeWordSessionPort;
  createWakePhraseAudioProcessor(): WakePhraseAudioProcessor;
  createAudioDiagnostics(...args: ConstructorParameters<typeof BrowserAudioDiagnostics>): BrowserAudioDiagnosticsPort;
  createPlaybackInterruption(...args: ConstructorParameters<typeof BrowserPlaybackInterruptionCoordinator>): BrowserPlaybackInterruptionPort;
  createWakeWordProvider(callbacks: WakeWordProviderCallbacks): WakeWordProvider;
  createSpeechPresenceGate(): SpeechPresenceGate;
}

export interface BrowserSatelliteAudioCallbacks {
  isBackendConnected(): boolean;
  isMessageSending(): boolean;
  onRecognizedText(text: string, turnId?: string): Promise<void>;
  onWakeAcknowledgementDue(): void;
}

export function createBrowserSatelliteAudioState(): BrowserSatelliteAudioState {
  return {
    voiceEnabled: false,
    voiceStatus: "语音尚未开启",
    speaking: false,
    playbackActive: false,
    microphoneStatus: "麦克风尚未开启",
    asrProcessing: false,
    speechState: "idle",
    lastRecordingBytes: 0,
    lastRecordingDurationMs: 0,
    lastRecordingAudio: null,
    lastRecordingMimeType: "",
    lastRecordingSource: null,
    recordingPlaying: false,
    continuousListeningState: "stopped",
    continuousListeningStatus: "自主监听尚未开启",
    microphoneProcessingStatus: "麦克风音频处理状态尚未读取",
    microphoneInputLevelDbfs: null,
    prePlaybackLevelDbfs: null,
    playbackInputLevelDbfs: null,
    playbackSpeechCandidateCount: 0,
    playbackSpeechConfirmedCount: 0,
    playbackSpeechPresenceStatus: "播报期间尚无人声检测结果",
    aecDiagnosticEnabled: null,
    aecDiagnosticBusy: false,
    aecDiagnosticSampleRate: null,
    aecDiagnosticStatus: "AEC 状态尚未读取",
    continuousLastSegmentDurationMs: 0,
    wakeWordState: "disabled",
    wakeSessionActive: false,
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
  private readonly audioDiagnostics: BrowserAudioDiagnosticsPort;
  private readonly playbackInterruption: BrowserPlaybackInterruptionPort;
  private readonly speechInteraction: BrowserSpeechInteractionPort;
  private readonly wakeWord: WakeWordProvider;
  private readonly continuousListening: BrowserContinuousListeningPort;
  private readonly terminal: TerminalCapabilities;
  private readonly sessionCoordinator: BrowserWakeWordSessionPort;
  private speechTurnPipeline: SpeechTurnPipeline | null = null;
  private speechCaptureSessionId: string | null = null;
  private readonly playbackCandidateSegmentIds = new Map<string, string>();
  private readonly cancelledPlaybackCandidateIds = new Set<string>();
  private playbackGeneration = 0;
  private playbackCandidateSequence = 0;
  private activePlaybackCandidateId: string | null = null;
  private continuousListeningTransition: Promise<void> | null = null;
  private microphoneResourceTransition: Promise<AudioPayload | null> | null = null;
  private audioDiagnosticsTransition: Promise<void> | null = null;
  private disposePromise: Promise<void> | null = null;
  private disposed = false;
  private initializing = true;
  private pendingPlaybackState: boolean | null = null;

  constructor(
    state: BrowserSatelliteAudioState,
    callbacks: BrowserSatelliteAudioCallbacks,
    dependencies: BrowserSatelliteAudioDependencies,
  ) {
    this.state = state;
    this.callbacks = callbacks;
    this.speechInteraction = dependencies.createSpeechInteraction({
      onStateChange: (value) => { if (!this.disposed) this.state.speechState = value; },
      onProcessingChange: (value) => { if (!this.disposed) this.state.asrProcessing = value; },
      onStatus: (message) => { if (!this.disposed) this.state.microphoneStatus = message; },
    });

    this.terminal = dependencies.createTerminal({
      speechCallbacks: {
        onStatus: (message) => { if (!this.disposed) this.state.voiceStatus = message; },
        onEnabled: (value) => { if (!this.disposed) this.state.voiceEnabled = value; },
        onSpeaking: (value) => {
          if (this.disposed) return;
          this.state.speaking = value;
          if (!value) this.sessionCoordinator?.markAssistantActivity();
        },
        onPlayback: (value) => {
          if (this.disposed) return;
          if (this.initializing) {
            this.pendingPlaybackState = value;
            return;
          }
          this.handlePlaybackState(value);
        },
      },
      listeningCallbacks: {
        onStatus: (message) => { if (!this.disposed) this.state.microphoneStatus = message; },
        onRecording: (value) => {
          if (this.disposed) return;
          if (value) {
            this.speechInteraction.setState("recording");
            return;
          }

          // A recording-stop callback may arrive while an earlier ASR task is
          // still running or queued. Do not let the microphone lifecycle reset
          // the independently owned recognition state to idle.
          if (!this.speechInteraction.isProcessing) {
            this.speechInteraction.setState("idle");
          }
        },
        onPlayback: (value) => { if (!this.disposed) this.state.recordingPlaying = value; },
        onAudioCaptured: (audio, durationMs) => {
          if (this.disposed) return;
          this.state.lastRecordingAudio = audio;
          this.state.lastRecordingDurationMs = durationMs;
          this.state.lastRecordingBytes = audio.bytes.byteLength;
          this.state.lastRecordingMimeType = audio.mimeType || "未知";
          this.state.lastRecordingSource = "manual";
        },
        onError: (error) => {
          if (this.disposed) return;
          this.speechInteraction.setState("error");
          console.error("麦克风采集失败：", error);
        },
      },
    });

    this.playbackInterruption = dependencies.createPlaybackInterruption(
      this.state,
      () => this.terminal.speech.interrupt(),
      () => this.terminal.speech.duckPlayback?.(0.22, 100) ?? false,
      () => this.terminal.speech.restorePlayback?.(120) ?? false,
    );
    const wakeWordCallbacks: WakeWordProviderCallbacks = {
      onStateChange: (value) => {
        if (this.disposed) return;
        this.state.wakeWordState = value;
        if (value === "disabled") this.sessionCoordinator?.handleWakeWordState(value);
      },
      onWake: () => {
        if (this.disposed) return;
        const candidateId = this.activePlaybackCandidateId;
        let abandonedPendingCandidate = false;
        if (
          candidateId
          && this.continuousListening.isPlaybackDecisionPending
          && this.playbackInterruption.abandonCandidate(candidateId)
        ) {
          abandonedPendingCandidate = true;
          this.cancelledPlaybackCandidateIds.add(candidateId);
          this.activePlaybackCandidateId = null;
          this.continuousListening.resumeCaptureAfterWake();
          if (this.speechCaptureSessionId) {
            this.speechTurnPipeline?.closeCaptureSession(this.speechCaptureSessionId);
            this.speechCaptureSessionId = null;
          }
        }
        // KWS remains the immediate interrupt owner. A candidate still being
        // captured is left intact so its wake phrase can be trimmed by ASR.
        this.sessionCoordinator?.handleWake();
        if (
          abandonedPendingCandidate
          && !this.terminal.speech.isPlaybackActive
          && this.continuousListening.currentState === "paused"
        ) {
          void this.continuousListening.resume().catch((error) => {
            if (!this.disposed) console.error("唤醒后恢复监听失败：", error);
          });
        }
      },
      onError: (error) => {
        if (this.disposed) return;
        console.error("本地唤醒词识别失败：", error);
        this.state.continuousListeningStatus = error instanceof Error ? error.message : "本地唤醒词识别失败";
      },
    };
    this.wakeWord = dependencies.createWakeWordProvider(wakeWordCallbacks);

    this.continuousListening = dependencies.createContinuousListening({
      onStateChange: (value) => {
        if (this.disposed) return;
        this.state.continuousListeningState = value;
        if (value === "stopped") {
          this.playbackInterruption.reset();
          this.activePlaybackCandidateId = null;
          if (this.speechCaptureSessionId) {
            this.speechTurnPipeline?.closeCaptureSession(this.speechCaptureSessionId);
            this.speechCaptureSessionId = null;
          }
        }
        if (value === "speech") this.sessionCoordinator?.handleSpeechStarted();
      },
      onStatus: (message) => { if (!this.disposed) this.state.continuousListeningStatus = message; },
      onPlaybackSpeechPresence: (observation) => { if (!this.disposed) this.playbackInterruption.observePresence(observation); },
      onPlaybackSpeechStart: () => {
        if (this.disposed) return;
        const candidateId = `${this.playbackGeneration}:${++this.playbackCandidateSequence}`;
        this.activePlaybackCandidateId = candidateId;
        this.playbackInterruption.handleSpeechStart(candidateId);
      },
      onPlaybackSpeechSegment: (audio, durationMs) => { if (!this.disposed) this.playbackInterruption.handleCapturedSegment(audio, durationMs); },
      onPlaybackSpeechCaptureFinished: (captured) => {
        if (this.disposed) return;
        const candidateId = this.activePlaybackCandidateId ?? undefined;
        const resolved = this.playbackInterruption.handleCaptureFinished(captured, candidateId);
        if (!captured && resolved) {
          this.activePlaybackCandidateId = null;
          this.releasePlaybackCandidateObservation();
        }
      },
      onAudioFrame: (samples, sampleRate) => {
        if (this.disposed) return;
        this.wakeWord.feedAudio(samples, sampleRate);
        this.audioDiagnostics.observeFrame(samples, this.terminal.speech.isPlaybackActive);
      },
      onSegment: (audio, durationMs, segmentStartedAt, speechPresenceConfirmed, segmentAudioStartSample, metadata) => {
        if (this.disposed) return;
        if (!this.speechTurnPipeline) {
          // Compatibility path remains active until runtime policy values are approved.
          void this.sessionCoordinator.handleSpeechSegment(
            audio,
            durationMs,
            segmentStartedAt,
            speechPresenceConfirmed,
            segmentAudioStartSample,
          );
          return;
        }

        try {
          this.speechCaptureSessionId = metadata.captureSessionId;
          if (this.playbackInterruption.isInterrupting && this.activePlaybackCandidateId) {
            this.playbackCandidateSegmentIds.set(metadata.segmentId, this.activePlaybackCandidateId);

          }
          this.speechTurnPipeline.registerCaptured({
            metadata,
            audio,
            segmentStartedAtWallClock: segmentStartedAt,
            segmentAudioStartSample,
          });
        } catch (error) {
          this.state.continuousListeningStatus = error instanceof Error
            ? `语音片段未能进入有序处理队列：${error.message}`
            : "语音片段未能进入有序处理队列";
          console.error("语音片段登记失败：", error);
        }
      },
      onError: (error) => {
        if (this.disposed) return;
        this.state.continuousListeningStatus = error instanceof Error ? error.message : "自主监听发生错误";
        console.error("自主监听失败：", error);
      },
      onInputStateChange: (change) => {
        if (this.disposed) return;
        if (change.message) this.state.continuousListeningStatus = change.message;
        if (
          change.state === "device-lost"
          || change.state === "permission-denied"
          || change.state === "unavailable"
        ) {
          // Losing the microphone ends the active listening run. Stop KWS too:
          // its worker must not remain logically ready without a live input source.
          this.wakeWord.stop();
        }
      },
    }, {
      audioInput: this.terminal.audioInput,
      speechPresenceGate: dependencies.createSpeechPresenceGate(),
    });

    this.audioDiagnostics = dependencies.createAudioDiagnostics(this.state, {
      audioInput: this.terminal.audioInput,
      listening: this.continuousListening,
      wakeWord: this.wakeWord,
    });



    this.sessionCoordinator = dependencies.createSessionCoordinator(
      this.wakeWord,
      this.continuousListening,
      this.speechInteraction,
      {
        isBusy: () => this.callbacks.isMessageSending()
          || (this.speechTurnPipeline?.isBusy ?? false)
          || this.terminal.speech.isSpeaking
          || this.speechInteraction.isProcessing
          || this.playbackInterruption.isInterrupting,
        isConnected: () => this.callbacks.isBackendConnected(),
        isSpeaking: () => this.terminal.speech.isSpeaking,
        interruptPlayback: () => this.terminal.speech.interrupt(),
        sendRecognizedText: (text) => this.disposed ? Promise.resolve() : this.callbacks.onRecognizedText(text),
        onWakeDetected: () => { if (!this.disposed) this.state.wakeSessionActive = true; },
        onWakeWordDisabled: () => { if (!this.disposed) this.state.wakeSessionActive = false; },
        onWakeAcknowledgementDue: () => { if (!this.disposed) this.callbacks.onWakeAcknowledgementDue(); },
        onContinuousStatus: (message) => { if (!this.disposed) this.state.continuousListeningStatus = message; },
        onSessionExpired: () => {
          if (this.disposed) return;
          this.state.wakeSessionActive = false;
          this.state.continuousListeningStatus = "30 秒没有有效人声交流，已回到待机；再次说“桂芬儿”即可唤醒";
        },
        onError: (error) => { if (!this.disposed) console.error("唤醒会话协调失败：", error); },
      },
      dependencies.createWakePhraseAudioProcessor(),
    );

    if (dependencies.speechTurnPolicy) {
      this.speechTurnPipeline = new SpeechTurnPipeline({
        ...dependencies.speechTurnPolicy,
        processCaptured: (segment, signal) => this.sessionCoordinator.processSpeechSegment(
          segment.audio,
          segment.metadata.durationMs,
          segment.segmentStartedAtWallClock,
          segment.metadata.speechPresenceConfirmed,
          segment.segmentAudioStartSample,
          signal,
        ),
        onTurn: (turn: UserTurn) => {
          if (this.disposed) return;
          const candidateId = turn.segmentIds
            .map((segmentId) => this.playbackCandidateSegmentIds.get(segmentId))
            .find((value): value is string => value !== undefined);
          for (const segmentId of turn.segmentIds) this.playbackCandidateSegmentIds.delete(segmentId);
          if (candidateId !== undefined && this.cancelledPlaybackCandidateIds.delete(candidateId)) {
            return;
          }

          if (candidateId !== undefined) {
            if (turn.state === "incomplete") {
              const resolved = this.playbackInterruption.resolveCandidate(false, candidateId);
              if (resolved) {
                if (this.activePlaybackCandidateId === candidateId) this.activePlaybackCandidateId = null;
                this.releasePlaybackCandidateObservation();
                this.state.continuousListeningStatus = "插话识别未能完成，已恢复原播报；请稍后重试";
              }
              return;
            }

            const decision = decidePlaybackInterruption({ transcript: turn.text });
            const candidateGeneration = Number(candidateId.slice(0, candidateId.indexOf(":")));
            const belongsToCurrentPlayback = candidateGeneration === this.playbackGeneration;
            const shouldInterruptCurrentPlayback = decision.action === "interrupt" && belongsToCurrentPlayback;
            const resolved = this.playbackInterruption.resolveCandidate(
              shouldInterruptCurrentPlayback,
              candidateId,
            );
            if (resolved) {
              if (this.activePlaybackCandidateId === candidateId) this.activePlaybackCandidateId = null;
              this.releasePlaybackCandidateObservation();
            }
            if (decision.action === "ignore") return;
          }

          if (turn.state === "incomplete") {
            this.state.continuousListeningStatus = `这一轮语音识别不完整（${turn.failures.length} 段失败），未自动发送；请重新表达或检查识别服务`;
            return;
          }
          const text = turn.text.trim();
          if (!text) {
            this.state.continuousListeningStatus = "本轮没有得到可发送的有效文字";
            return;
          }
          this.state.continuousListeningStatus = "完整语音表达已整理，正在交给桂芬儿……";
          void this.callbacks.onRecognizedText(text, turn.turnId).catch((error) => {
            if (this.disposed) return;
            this.state.continuousListeningStatus = error instanceof Error
              ? `语音表达交付失败：${error.message}`
              : "语音表达交付失败";
          });
        },
        onFault: (fault) => {
          if (this.disposed) return;
          this.state.continuousListeningStatus = fault.message;
          const candidateId = this.activePlaybackCandidateId;
          if (candidateId && this.playbackInterruption.resolveCandidate(false, candidateId)) {
            this.activePlaybackCandidateId = null;
            this.releasePlaybackCandidateObservation();
          }
        },
      });
    }

    this.initializing = false;
    if (this.pendingPlaybackState !== null) {
      const playbackState = this.pendingPlaybackState;
      this.pendingPlaybackState = null;
      this.handlePlaybackState(playbackState);
    }
  }

  start(): void {
    if (!this.disposed) this.sessionCoordinator.start();
  }

  setSpeechState(state: SpeechInteractionState): void {
    if (this.disposed) return;
    this.speechInteraction.setState(state);
  }

  markAssistantActivity(): void {
    if (this.disposed) return;
    this.sessionCoordinator.markAssistantActivity();
  }

  speak(text: string): void {
    if (this.disposed) return;
    this.terminal.speech.speak(text);
  }

  toggleVoice(): void {
    if (this.disposed) return;
    this.terminal.speech.toggle();
  }

  async toggleMicrophone(): Promise<void> {
    if (this.disposed || this.microphoneResourceTransition) return;

    const transition = this.performMicrophoneResourceToggle();
    this.microphoneResourceTransition = transition;
    let audio: AudioPayload | null = null;
    try {
      audio = await transition;
    } catch (error) {
      if (!this.disposed) this.state.microphoneStatus = error instanceof Error ? error.message : "麦克风启动失败";
    } finally {
      if (this.microphoneResourceTransition === transition) {
        this.microphoneResourceTransition = null;
      }
    }

    // Microphone teardown is independent from ASR. Disposal waits for the
    // resource transition, but never has to wait for a cloud recognition task.
    if (audio && !this.disposed) {
      await this.transcribeAudio(audio, this.state.lastRecordingDurationMs);
    }
  }

  private async performMicrophoneResourceToggle(): Promise<AudioPayload | null> {
    if (this.terminal.listening.isRecording) {
      return await this.terminal.listening.stopRecording();
    }

    if (this.terminal.listening.isPlaying) this.terminal.listening.stopPlayback();
    this.state.lastRecordingBytes = 0;
    this.state.lastRecordingDurationMs = 0;
    this.state.lastRecordingAudio = null;
    this.state.lastRecordingMimeType = "";
    this.state.lastRecordingSource = "manual";
    await this.terminal.listening.startRecording();
    return null;
  }

  async toggleContinuousListening(): Promise<void> {
    if (this.disposed || this.continuousListeningTransition) return;

    const transition = this.performContinuousListeningToggle();
    this.continuousListeningTransition = transition;
    try {
      await transition;
    } finally {
      if (this.continuousListeningTransition === transition) {
        this.continuousListeningTransition = null;
      }
    }
  }

  private async performContinuousListeningToggle(): Promise<void> {
    try {
      if (this.continuousListening.isActive) {
        await this.continuousListening.stop();
        if (this.disposed) return;
        this.state.microphoneProcessingStatus = "麦克风音频处理状态未读取（监听已关闭）";
        this.wakeWord.stop();
      } else {
        if (this.terminal.listening.isRecording) {
          this.state.continuousListeningStatus = "请先停止手动录音，再开启自主监听";
          return;
        }
        await this.wakeWord.start();
        if (this.disposed) return;
        await this.continuousListening.start();
        if (this.disposed) return;
        this.audioDiagnostics.refreshMicrophoneSettings();
        if (this.terminal.speech.isSpeaking) await this.continuousListening.suspend();
      }
    } catch (error) {
      if (this.disposed) return;
      if (!this.continuousListening.isActive && this.wakeWord.currentState !== "error") this.wakeWord.stop();
      this.state.continuousListeningStatus = error instanceof Error ? error.message : "无法切换自主监听";
    }
  }

  async toggleAecDiagnostic(): Promise<void> {
    if (this.disposed || this.audioDiagnosticsTransition) return;
    const transition = this.audioDiagnostics.toggleAec(
      this.terminal.speech.isSpeaking,
      this.terminal.speech.isPlaybackActive,
    );
    this.audioDiagnosticsTransition = transition;
    try {
      await transition;
    } finally {
      if (this.audioDiagnosticsTransition === transition) {
        this.audioDiagnosticsTransition = null;
      }
    }
  }

  async toggleRecordingPlayback(): Promise<void> {
    if (this.disposed || !this.state.lastRecordingAudio) return;
    try {
      if (this.terminal.listening.isPlaying) {
        this.terminal.listening.stopPlayback();
        this.state.microphoneStatus = "已停止录音回放";
      } else {
        if (this.terminal.listening.isRecording) {
          this.state.microphoneStatus = "请先停止手动录音，再播放最近一次录音";
          return;
        }
        await this.terminal.listening.playRecording(this.state.lastRecordingAudio);
      }
    } catch (error) {
      if (!this.disposed) this.state.microphoneStatus = error instanceof Error ? error.message : "录音回放失败";
    }
  }

  markRecordingDownloaded(): void {
    if (this.disposed) return;
    this.state.microphoneStatus = "最近一次录音已开始下载";
  }

  cancelPendingWakeAcknowledgement(): void {
    if (this.disposed) return;
    this.sessionCoordinator.cancelPendingWakeAcknowledgement();
  }

  dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise;
    if (this.disposed) return Promise.resolve();

    this.disposed = true;
    this.pendingPlaybackState = null;
    // Publish the shared teardown promise before invoking any disposer. This
    // makes concurrent callers wait for the same complete resource release.
    this.disposePromise = Promise.resolve().then(async () => {
      try {
        if (this.speechCaptureSessionId) {
          this.speechTurnPipeline?.closeCaptureSession(this.speechCaptureSessionId);
          this.speechCaptureSessionId = null;
        }
        this.speechTurnPipeline?.dispose();
        this.speechTurnPipeline = null;
        this.playbackCandidateSegmentIds.clear();
        this.cancelledPlaybackCandidateIds.clear();
        this.activePlaybackCandidateId = null;
        this.playbackInterruption.reset();
        this.sessionCoordinator.dispose();
        await this.continuousListeningTransition?.catch(() => {});
        await this.microphoneResourceTransition?.catch(() => {});
        await this.audioDiagnosticsTransition?.catch(() => {});
        await Promise.all([
          this.continuousListening.dispose(),
          this.wakeWord.dispose(),
        ]);
      } finally {
        await this.terminal.dispose();
      }
    });
    return this.disposePromise;
  }

  private async transcribeAudio(audio: AudioPayload, durationMs?: number): Promise<void> {
    let result;
    try {
      result = await this.speechInteraction.recognize(audio, durationMs);
    } catch (error) {
      console.error("语音识别失败：", error);
      return;
    }
    if (result && !this.disposed) await this.callbacks.onRecognizedText(result.text);
  }

  private releasePlaybackCandidateObservation(): void {
    this.continuousListening.resolvePlaybackSpeechCandidate();
    if (!this.terminal.speech.isPlaybackActive && this.continuousListening.currentState === "paused") {
      void this.continuousListening.resume().catch((error) => {
        if (!this.disposed) console.error("插话判定结束后恢复监听失败：", error);
      });
    }
  }

  private handlePlaybackState(value: boolean): void {
    if (this.disposed) return;
    if (this.initializing) {
      this.pendingPlaybackState = value;
      return;
    }

    if (value && !this.state.playbackActive) {
      // Candidate IDs retain the playback generation they came from. A late
      // ASR result may finish, but it cannot interrupt a newer playback source.
      this.playbackGeneration += 1;
      if (this.playbackInterruption.isInterrupting) this.playbackInterruption.duckCurrentPlayback();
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
