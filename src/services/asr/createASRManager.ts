import { ASRManager } from "./ASRManager";
import { FasterWhisperProvider } from "./providers/FasterWhisperProvider";
import { OpenAICompatibleASRProvider } from "./providers/OpenAICompatibleASRProvider";
import {
  DEFAULT_VOICE_CAPABILITY_SETTINGS,
  type VoiceCapabilitySettings,
} from "../../core/VoiceCapabilitySettings.ts";

/** 只装配当前终端明确选择的 ASR Provider，不做隐式回退或双发。 */
export function createASRManager(
  settings: VoiceCapabilitySettings = DEFAULT_VOICE_CAPABILITY_SETTINGS,
): ASRManager {
  const provider = settings.asr.provider === "sensevoice"
    ? new OpenAICompatibleASRProvider({
      id: "sensevoice-small",
      name: "SenseVoice Small（FunASR GGUF）",
      endpoint: settings.asr.endpoint,
      ...(settings.asr.model ? { model: settings.asr.model } : {}),
    })
    : settings.asr.provider === "openai-compatible"
      ? new OpenAICompatibleASRProvider({
        id: "openai-compatible-asr",
        name: "自定义 OpenAI 兼容 ASR",
        endpoint: settings.asr.endpoint,
        ...(settings.asr.model ? { model: settings.asr.model } : {}),
      })
      : new FasterWhisperProvider(settings.asr.endpoint, settings.asr.model || undefined);

  return new ASRManager([provider], provider.id);
}
