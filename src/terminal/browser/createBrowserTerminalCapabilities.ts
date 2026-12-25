import type {
  ObservableSpeechOutputCapability,
  TerminalCapabilities,
  TerminalListeningCallbacks,
  TerminalSpeechCallbacks,
} from "../../core/TerminalCapabilities";
import { EdgeTtsClient } from "../../services/tts/EdgeTtsClient";
import { OpenAICompatibleTTSProvider } from "../../services/tts/OpenAICompatibleTTSProvider";
import { DEFAULT_VOICE_CAPABILITY_SETTINGS, type VoiceCapabilitySettings } from "../../core/VoiceCapabilitySettings.ts";
import { TTSManager } from "../../services/tts/TTSManager";
import { SpeechOutput } from "./SpeechOutput.ts";
import { BrowserAudioInput } from "./BrowserAudioInput";
import { BrowserMicrophoneSession } from "./BrowserMicrophoneSession.ts";
import { BrowserAudioInputCapability } from "./BrowserAudioInputCapability";
import type { ObservableAudioInputCapability } from "../../core/AudioInputCapability.ts";
import { BrowserAudioFrameSource } from "./BrowserAudioFrameSource";

export interface BrowserTerminalCapabilities extends TerminalCapabilities {
  readonly speech: ObservableSpeechOutputCapability;
  readonly audioInput: ObservableAudioInputCapability;
  /** Browser-owned shared microphone session used by every browser audio consumer. */
  readonly microphoneSession: BrowserMicrophoneSession;
}

export interface BrowserTerminalOptions {
  speechCallbacks: TerminalSpeechCallbacks;
  listeningCallbacks: TerminalListeningCallbacks;
  voiceSettings?: VoiceCapabilitySettings;
}

/** 浏览器终端能力工厂：语音输出与麦克风采集均属于终端本地能力。 */
export function createBrowserTerminalCapabilities(
  options: BrowserTerminalOptions,
): BrowserTerminalCapabilities {
  const microphoneSession = new BrowserMicrophoneSession();
  const voiceSettings = options.voiceSettings ?? DEFAULT_VOICE_CAPABILITY_SETTINGS;
  const ttsProvider = voiceSettings.tts.provider === "openai-compatible"
    ? new OpenAICompatibleTTSProvider({
      id: "openai-compatible-tts",
      name: "OpenAI 兼容 TTS（Qwen 等）",
      endpoint: voiceSettings.tts.endpoint,
      ...(voiceSettings.tts.model ? { model: voiceSettings.tts.model } : {}),
      ...(voiceSettings.tts.voice ? { voice: voiceSettings.tts.voice } : {}),
      speed: voiceSettings.tts.speed,
      responseFormat: voiceSettings.tts.responseFormat,
    })
    : new EdgeTtsClient({
      endpoint: voiceSettings.tts.endpoint,
      model: voiceSettings.tts.model || "tts-1",
      voice: voiceSettings.tts.voice || "zh-CN-XiaoxiaoNeural",
      speed: voiceSettings.tts.speed,
    });
  const ttsManager = new TTSManager([ttsProvider], ttsProvider.id);
  const speech = new SpeechOutput(ttsManager, options.speechCallbacks);
  const listening = new BrowserAudioInput(options.listeningCallbacks, microphoneSession);
  const audioInput = new BrowserAudioInputCapability(
    microphoneSession,
    (stream) => new BrowserAudioFrameSource(stream),
  );

  return {
    microphoneSession,
    audioInput,
    speech,
    listening,
    async dispose() {
      try {
        await Promise.all([speech.dispose(), listening.dispose(), audioInput.dispose()]);
      } finally {
        microphoneSession.dispose();
      }
    },
  };
}
