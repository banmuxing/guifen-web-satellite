import { WakeWordCommandGate } from "./WakeWordCommandGate.ts";
import type { AudioPayload } from "../core/AudioPayload.ts";
import type { SpeechRecognitionResult } from "./SpeechTurnContracts.ts";
import { WAKE_ACKNOWLEDGEMENT_DELAY_MS, shouldRequestWakeAcknowledgement } from "./WakeAcknowledgement.ts";
import type { SpeechRecognitionPort } from "./SpeechRecognitionPort.ts";
import type { WakePhraseAudioProcessor } from "./WakePhraseAudioProcessor.ts";

export interface WakeWordSessionPort {
  flush(): Promise<void>;
  readonly lastDetectionEndSample: number;
}

export type ListeningSessionState =
  | "stopped"
  | "requesting-permission"
  | "calibrating"
  | "paused"
  | "listening"
  | "speech";

export interface ListeningSessionPort {
  readonly currentState: ListeningSessionState;
  setConversationSessionActive(active: boolean): void;
}

export interface SessionTimerScheduler {
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultScheduler: SessionTimerScheduler = {
  setInterval: (callback, delayMs) => globalThis.setInterval(callback, delayMs),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>),
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export interface WakeWordSessionCoordinatorCallbacks {
  isBusy(): boolean;
  isConnected(): boolean;
  isSpeaking(): boolean;
  interruptPlayback(): void;
  sendRecognizedText(text: string): Promise<void>;
  onWakeDetected(): void;
  onWakeWordDisabled(): void;
  onWakeAcknowledgementDue(): void;
  onContinuousStatus(message: string): void;
  onSessionExpired(): void;
  onError(error: unknown): void;
}

/**
 * Coordinates wake authorization, utterance handoff, and the 30-second
 * conversation lifecycle. It has no Vue, DOM, platform, or backend dependency.
 */
export class WakeWordSessionCoordinator {
  private readonly commandGate = new WakeWordCommandGate(30000);
  private idleTimer: unknown = null;
  private acknowledgementTimer: unknown = null;
  private pendingSegments = 0;
  private disposed = false;

  private readonly wakeWord: WakeWordSessionPort;
  private readonly continuousListening: ListeningSessionPort;
  private readonly speechInteraction: SpeechRecognitionPort;
  private readonly callbacks: WakeWordSessionCoordinatorCallbacks;
  private readonly scheduler: SessionTimerScheduler;
  private readonly audioProcessor: WakePhraseAudioProcessor;

  constructor(
    wakeWord: WakeWordSessionPort,
    continuousListening: ListeningSessionPort,
    speechInteraction: SpeechRecognitionPort,
    callbacks: WakeWordSessionCoordinatorCallbacks,
    audioProcessor: WakePhraseAudioProcessor,
    scheduler: SessionTimerScheduler = defaultScheduler,
  ) {
    this.wakeWord = wakeWord;
    this.continuousListening = continuousListening;
    this.speechInteraction = speechInteraction;
    this.callbacks = callbacks;
    this.audioProcessor = audioProcessor;
    this.scheduler = scheduler;
  }

  get pendingSpeechSegments(): number {
    return this.pendingSegments;
  }

  get hasSession(): boolean {
    return this.commandGate.hasSession;
  }

  start(): void {
    if (this.disposed || this.idleTimer !== null) return;
    this.idleTimer = this.scheduler.setInterval(() => this.checkIdleTimeout(), 500);
  }

  handleWakeWordState(state: "disabled" | "loading" | "ready" | "error"): void {
    if (this.disposed || state !== "disabled") return;
    this.cancelPendingWakeAcknowledgement();
    this.commandGate.reset();
    this.continuousListening.setConversationSessionActive(false);
    this.callbacks.onWakeWordDisabled();
  }

  handleWake(): void {
    if (this.disposed) return;
    this.cancelPendingWakeAcknowledgement();
    this.commandGate.markWake();
    this.continuousListening.setConversationSessionActive(true);
    this.callbacks.onWakeDetected();
    if (this.callbacks.isSpeaking()) this.callbacks.interruptPlayback();
    this.callbacks.onContinuousStatus("已唤醒桂芬儿，可以开始交流；1–2 秒思考停顿会保留在同一句话中");
  }

  handleSpeechStarted(): void {
    if (this.disposed) return;
    this.cancelPendingWakeAcknowledgement();
  }

  markAssistantActivity(): void {
    if (this.disposed) return;
    this.commandGate.markAssistantActivity();
  }

  cancelPendingWakeAcknowledgement(): void {
    if (this.acknowledgementTimer === null) return;
    this.scheduler.clearTimeout(this.acknowledgementTimer);
    this.acknowledgementTimer = null;
  }

  async handleSpeechSegment(
    audio: AudioPayload,
    durationMs: number,
    segmentStartedAt: number,
    speechPresenceConfirmed: boolean,
    segmentAudioStartSample: number,
  ): Promise<void> {
    const result = await this.processSpeechSegment(
      audio,
      durationMs,
      segmentStartedAt,
      speechPresenceConfirmed,
      segmentAudioStartSample,
    );
    if (result.status !== "recognized" || this.disposed) return;
    try {
      await this.callbacks.sendRecognizedText(result.text);
    } catch (error) {
      if (this.disposed) return;
      this.callbacks.onContinuousStatus(error instanceof Error
        ? `语音消息交付失败：${error.message}`
        : "语音消息交付失败");
      this.callbacks.onError(error);
    }
  }

  /**
   * Runs wake authorization and ASR for one captured segment.
   * Message delivery is intentionally left to the finalized UserTurn.
   */
  async processSpeechSegment(
    audio: AudioPayload,
    durationMs: number,
    segmentStartedAt: number,
    speechPresenceConfirmed: boolean,
    segmentAudioStartSample: number,
    signal?: AbortSignal,
  ): Promise<SpeechRecognitionResult> {
    if (this.disposed) return { status: "empty" };
    this.pendingSegments += 1;

    try {
      // The frame is queued into KWS before VAD reports speechEnded. Wait for
      // KWS so a same-utterance "桂芬儿 + command" cannot miss its wake result.
      if (signal?.aborted) return { status: "empty" };
      await this.wakeWord.flush();
      if (this.disposed || signal?.aborted) return { status: "empty" };

      const endedAt = Date.now();
      const wakeInThisUtterance = this.commandGate.wasWakeDetectedDuringUtterance(segmentStartedAt, endedAt);
      const speechStartedInActiveSession = this.commandGate.isActiveAt(segmentStartedAt);

      // A locally confirmed utterance that began before the idle deadline may
      // finish after it. Refresh it, but never revive a session with later speech.
      if (speechPresenceConfirmed && speechStartedInActiveSession) {
        this.commandGate.markValidSpeech(endedAt);
      } else if (wakeInThisUtterance) {
        this.commandGate.markValidSpeech(endedAt);
      }

      const wakeAuthorized = this.commandGate.isActiveAt(endedAt);
      if (!wakeAuthorized && !wakeInThisUtterance) {
        this.callbacks.onContinuousStatus(speechPresenceConfirmed
          ? `本地检测到有效人声（${(durationMs / 1000).toFixed(1)} 秒）；尚未唤醒，音频留在本地`
          : `本地检测到环境声音（${(durationMs / 1000).toFixed(1)} 秒）；未通过人声门控，音频未上传`);
        return { status: "empty" };
      }

      if (!speechPresenceConfirmed && !wakeInThisUtterance) {
        this.callbacks.onContinuousStatus("唤醒后的候选声音未通过本地人声检测；音频留在本地，未上传 ASR");
        return { status: "empty" };
      }

      if (wakeInThisUtterance) {
        const wakeEndSample = this.wakeWord.lastDetectionEndSample;
        const samplesAfterWake = wakeEndSample - segmentAudioStartSample;
        if (!Number.isFinite(samplesAfterWake) || samplesAfterWake <= 0) {
          if (shouldRequestWakeAcknowledgement(wakeInThisUtterance, false)) this.scheduleWakeAcknowledgement();
          this.callbacks.onContinuousStatus("已唤醒桂芬儿，等待下一句话；唤醒词本身不会上传 ASR");
          return { status: "empty" };
        }

        const wakeOffsetMs = samplesAfterWake * 1000 / 16000 + 120;
        const commandAudio = await this.audioProcessor.trimLeadingWakePhrase(audio, wakeOffsetMs, 300);
        if (this.disposed || signal?.aborted) return { status: "empty" };
        if (!commandAudio) {
          if (shouldRequestWakeAcknowledgement(wakeInThisUtterance, false)) this.scheduleWakeAcknowledgement();
          this.callbacks.onContinuousStatus("已唤醒桂芬儿，等待你的指令；唤醒词本身不会上传 ASR");
          return { status: "empty" };
        }

        audio = commandAudio;
        durationMs = Math.max(0, durationMs - wakeOffsetMs);
      }

      this.callbacks.onContinuousStatus("本地人声已通过门控，正在识别……");
      const result = await this.speechInteraction.recognize(audio, durationMs, signal);
      if (this.disposed || signal?.aborted || !result) return { status: "empty" };

      const command = this.commandGate.resolveTranscript(result.text, Date.now());
      if (!command) {
        this.callbacks.onContinuousStatus("已唤醒，等待你的下一句话；30 秒无有效人声将自动待机");
        return { status: "empty", provider: result.provider };
      }

      this.callbacks.onContinuousStatus("语音片段识别完成，等待完整表达整理……");
      return { status: "recognized", text: command, provider: result.provider };
    } catch (error) {
      if (this.disposed || signal?.aborted) return { status: "empty" };
      this.callbacks.onContinuousStatus(error instanceof Error
        ? `唤醒后的语音识别失败：${error.message}`
        : "唤醒后的语音识别失败，请再说一次");
      this.callbacks.onError(error);
      return {
        status: "failed",
        error: {
          code: "speech.wake-or-recognition-failed",
          message: error instanceof Error ? error.message : "唤醒后的语音识别失败",
        },
      };
    } finally {
      this.pendingSegments = Math.max(0, this.pendingSegments - 1);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.idleTimer !== null) this.scheduler.clearInterval(this.idleTimer);
    this.idleTimer = null;
    this.cancelPendingWakeAcknowledgement();
    this.pendingSegments = 0;
    this.commandGate.reset();
    this.continuousListening.setConversationSessionActive(false);
  }

  private scheduleWakeAcknowledgement(): void {
    this.cancelPendingWakeAcknowledgement();
    this.acknowledgementTimer = this.scheduler.setTimeout(() => {
      this.acknowledgementTimer = null;
      if (!this.disposed && this.commandGate.isActiveAt(Date.now())) {
        this.callbacks.onWakeAcknowledgementDue();
      }
    }, WAKE_ACKNOWLEDGEMENT_DELAY_MS);
  }

  private checkIdleTimeout(): void {
    if (this.disposed || !this.commandGate.hasSession) return;
    if (
      this.callbacks.isBusy()
      || this.pendingSegments > 0
      || this.continuousListening.currentState === "speech"
    ) return;

    if (!this.commandGate.isActiveAt(Date.now())) {
      this.commandGate.reset();
      this.continuousListening.setConversationSessionActive(false);
      this.cancelPendingWakeAcknowledgement();
      this.callbacks.onSessionExpired();
    }
  }
}
