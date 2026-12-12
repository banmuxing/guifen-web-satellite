import { SerialTaskQueue } from "./SerialTaskQueue.ts";
import type { AudioPayload } from "../core/AudioPayload.ts";
import type { ASRTranscriptionPort, SpeechRecognitionResult } from "./SpeechRecognitionPort.ts";

export type SpeechInteractionState =
  | "idle"
  | "recording"
  | "transcribing"
  | "recognized"
  | "sending"
  | "waiting-reply"
  | "error";

export interface SpeechInteractionCallbacks {
  onStateChange(state: SpeechInteractionState): void;
  onProcessingChange(processing: boolean): void;
  onStatus(message: string): void;
}

/**
 * 语音识别交互流程。
 * 负责识别任务的生命周期和状态，不直接操作麦克风、聊天页面或具体中枢。
 */
export class SpeechInteraction {
  private processing = false;
  private pendingRecognitions = 0;
  private readonly recognitionQueue = new SerialTaskQueue();
  private state: SpeechInteractionState = "idle";

  private readonly asr: ASRTranscriptionPort;
  private readonly callbacks: SpeechInteractionCallbacks;
  private readonly language: string;

  constructor(
    asr: ASRTranscriptionPort,
    callbacks: SpeechInteractionCallbacks,
    language = "zh",
  ) {
    this.asr = asr;
    this.callbacks = callbacks;
    this.language = language;
  }

  get isProcessing(): boolean {
    return this.processing || this.pendingRecognitions > 0;
  }

  get currentState(): SpeechInteractionState {
    return this.state;
  }

  setState(state: SpeechInteractionState): void {
    this.state = state;
    this.callbacks.onStateChange(state);
  }

  async recognize(audio: AudioPayload, durationMs?: number): Promise<SpeechRecognitionResult | null> {
    if (!audio.bytes.byteLength) {
      if (!this.isProcessing) this.setState("idle");
      this.callbacks.onStatus("录音为空，无法识别");
      return null;
    }

    // 仅过滤几乎没有音频数据的误触录音，避免误伤正常的短词和语气词。
    const nearlyEmpty = audio.bytes.byteLength < 256;
    const tooBriefAndTiny = durationMs !== undefined && durationMs < 150 && audio.bytes.byteLength < 384;
    if (nearlyEmpty || tooBriefAndTiny) {
      if (!this.isProcessing) this.setState("idle");
      this.callbacks.onStatus("录音时间过短或音频数据不足，请再说一次");
      return null;
    }

    const queuedBehindAnotherRequest = this.isProcessing;
    this.pendingRecognitions += 1;
    if (queuedBehindAnotherRequest) {
      this.callbacks.onStatus("上一段语音正在识别，当前语音已排队等待处理");
    }

    return this.recognitionQueue.enqueue(async () => {
      this.pendingRecognitions -= 1;
      this.processing = true;
      this.callbacks.onProcessingChange(true);
      this.setState("transcribing");
      this.callbacks.onStatus("正在识别语音……");

      try {
        const result = await this.asr.transcribe({
          audio,
          language: this.language,
        });

        if (!result.text) {
          this.setState("idle");
          this.callbacks.onStatus("没有识别到清晰的语音，请再试一次");
          return null;
        }

        this.setState("recognized");
        this.callbacks.onStatus(`语音识别完成（${result.provider}）`);
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : "请检查 ASR 服务";
        this.setState("error");
        this.callbacks.onStatus(`语音识别失败：${message}`);
        throw error;
      } finally {
        this.processing = false;
        // Keep the busy indicator active while another captured utterance is queued.
        this.callbacks.onProcessingChange(this.pendingRecognitions > 0);
      }
    });
  }
}
