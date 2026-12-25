import { OpenAICompatibleASRProvider } from "./OpenAICompatibleASRProvider";

/** 当前台式机 Faster-Whisper 服务的适配器。 */
export class FasterWhisperProvider extends OpenAICompatibleASRProvider {
  constructor(endpoint = "/core/voice/asr/v1/audio/transcriptions", model?: string) {
    super({
      id: "faster-whisper-local",
      name: "本地 Faster-Whisper",
      endpoint,
      ...(model ? { model } : {}),
    });
  }
}
