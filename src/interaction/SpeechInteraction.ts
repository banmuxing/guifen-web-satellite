import type { ASRManager } from "../services/asr/ASRManager";
import type { ASRResult } from "../services/asr/ASRProvider";

export interface SpeechInteractionCallbacks {
  onProcessingChange(processing: boolean): void;
  onStatus(message: string): void;
}

/**
 * 语音识别交互流程。
 * 负责识别任务的生命周期和状态，不直接操作麦克风、聊天页面或具体中枢。
 */
export class SpeechInteraction {
  private processing = false;

  constructor(
    private readonly asrManager: ASRManager,
    private readonly callbacks: SpeechInteractionCallbacks,
    private readonly language = "zh",
  ) {}

  get isProcessing(): boolean {
    return this.processing;
  }

  async recognize(audio: Blob): Promise<ASRResult | null> {
    if (this.processing) {
      throw new Error("上一段语音仍在识别，请稍候");
    }

    if (!audio.size) {
      this.callbacks.onStatus("录音为空，无法识别");
      return null;
    }

    this.processing = true;
    this.callbacks.onProcessingChange(true);
    this.callbacks.onStatus("正在识别语音……");

    try {
      const result = await this.asrManager.transcribe({
        audio,
        language: this.language,
      });

      if (!result.text) {
        this.callbacks.onStatus("没有识别到清晰的语音，请再试一次");
        return null;
      }

      this.callbacks.onStatus(`语音识别完成（${result.provider}）`);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "请检查 ASR 服务";
      this.callbacks.onStatus(`语音识别失败：${message}`);
      throw error;
    } finally {
      this.processing = false;
      this.callbacks.onProcessingChange(false);
    }
  }
}
