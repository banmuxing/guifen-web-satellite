import { SpeechInteraction } from "./SpeechInteraction";
import type { SpeechInteractionState } from "./SpeechInteraction";
import { ContinuousListeningService } from "../services/vad/ContinuousListeningService";
import { trimMonoPcm16Wav } from "../services/vad/encodePcmWav";
import { WakeWordService, type WakeWordState } from "../services/wake-word/WakeWordService";
import { WakeWordCommandGate } from "../services/wake-word/WakeWordCommandGate";
import { WAKE_ACKNOWLEDGEMENT_DELAY_MS, shouldRequestWakeAcknowledgement } from "../services/wake-word/WakeAcknowledgement";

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
 * conversation lifecycle. No Vue, DOM, or concrete backend dependency.
 */
export class WakeWordSessionCoordinator {
  private readonly commandGate = new WakeWordCommandGate(30000);
  private idleTimer: number | null = null;
  private acknowledgementTimer: number | null = null;
  private pendingSegments = 0;
  private disposed = false;

  constructor(
    private readonly wakeWord: WakeWordService,
    private readonly continuousListening: ContinuousListeningService,
    private readonly speechInteraction: SpeechInteraction,
    private readonly callbacks: WakeWordSessionCoordinatorCallbacks,
  ) {}

  get pendingSpeechSegments(): number {
    return this.pendingSegments;
  }

  start(): void {
    if (this.disposed || this.idleTimer !== null) return;
    this.idleTimer = window.setInterval(() => this.checkIdleTimeout(), 500);
  }

  handleWakeWordState(state: WakeWordState): void {
    if (state !== "disabled") return;
    this.cancelPendingWakeAcknowledgement();
    this.commandGate.reset();
    this.continuousListening.setConversationSessionActive(false);
    this.callbacks.onWakeWordDisabled();
  }

  handleWake(): void {
    this.cancelPendingWakeAcknowledgement();
    this.commandGate.markWake();
    this.continuousListening.setConversationSessionActive(true);
    this.callbacks.onWakeDetected();
    if (this.callbacks.isSpeaking()) this.callbacks.interruptPlayback();
    this.callbacks.onContinuousStatus("已唤醒桂芬儿，可以开始交流；1–2 秒思考停顿会保留在同一句话中");
  }

  handleSpeechStarted(): void {
    this.cancelPendingWakeAcknowledgement();
  }

  markAssistantActivity(): void {
    this.commandGate.markAssistantActivity();
  }

  cancelPendingWakeAcknowledgement(): void {
    if (this.acknowledgementTimer === null) return;
    window.clearTimeout(this.acknowledgementTimer);
    this.acknowledgementTimer = null;
  }

  async handleSpeechSegment(
    audio: Blob,
    durationMs: number,
    segmentStartedAt: number,
    speechPresenceConfirmed: boolean,
    segmentAudioStartSample: number,
  ): Promise<void> {
    if (this.disposed) return;
    this.pendingSegments += 1;

    try {
      // The frame is queued into KWS before VAD reports speechEnded. Wait for
      // KWS so a same-utterance "桂芬儿 + command" cannot miss its wake result.
      await this.wakeWord.flush();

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
        return;
      }

      if (!speechPresenceConfirmed && !wakeInThisUtterance) {
        this.callbacks.onContinuousStatus("唤醒后的候选声音未通过本地人声检测；音频留在本地，未上传 ASR");
        return;
      }

      if (wakeInThisUtterance) {
        const wakeEndSample = this.wakeWord.lastDetectionEndSample;
        const samplesAfterWake = wakeEndSample - segmentAudioStartSample;
        if (!Number.isFinite(samplesAfterWake) || samplesAfterWake <= 0) {
          if (shouldRequestWakeAcknowledgement(wakeInThisUtterance, false)) this.scheduleWakeAcknowledgement();
          this.callbacks.onContinuousStatus("已唤醒桂芬儿，等待下一句话；唤醒词本身不会上传 ASR");
          return;
        }

        const wakeOffsetMs = samplesAfterWake * 1000 / 16000 + 120;
        const commandAudio = await trimMonoPcm16Wav(audio, wakeOffsetMs, 300);
        if (!commandAudio) {
          if (shouldRequestWakeAcknowledgement(wakeInThisUtterance, false)) this.scheduleWakeAcknowledgement();
          this.callbacks.onContinuousStatus("已唤醒桂芬儿，等待你的指令；唤醒词本身不会上传 ASR");
          return;
        }

        audio = commandAudio;
        durationMs = Math.max(0, durationMs - wakeOffsetMs);
      }

      this.callbacks.onContinuousStatus("本地人声已通过门控，正在识别……");
      const result = await this.speechInteraction.recognize(audio, durationMs);
      if (!result) return;

      const command = this.commandGate.resolveTranscript(result.text, Date.now());
      if (!command) {
        this.callbacks.onContinuousStatus("已唤醒，等待你的下一句话；30 秒无有效人声将自动待机");
        return;
      }

      await this.callbacks.sendRecognizedText(command);
      this.callbacks.onContinuousStatus(this.callbacks.isConnected()
        ? "这一轮已发送，桂芬儿继续聆听；30 秒无有效人声将自动待机"
        : "指令已识别；后台未连接，文字已放入输入框");
    } catch (error) {
      this.callbacks.onContinuousStatus(error instanceof Error
        ? `唤醒后的语音识别失败：${error.message}`
        : "唤醒后的语音识别失败，请再说一次");
      this.callbacks.onError(error);
    } finally {
      this.pendingSegments = Math.max(0, this.pendingSegments - 1);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.idleTimer !== null) window.clearInterval(this.idleTimer);
    this.idleTimer = null;
    this.cancelPendingWakeAcknowledgement();
    this.pendingSegments = 0;
    this.commandGate.reset();
    this.continuousListening.setConversationSessionActive(false);
  }

  private scheduleWakeAcknowledgement(): void {
    this.cancelPendingWakeAcknowledgement();
    this.acknowledgementTimer = window.setTimeout(() => {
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
