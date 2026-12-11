import type {
  TerminalCapabilities,
  TerminalListeningCallbacks,
  TerminalSpeechCallbacks,
} from "../../core/TerminalCapabilities";
import { EdgeTtsClient } from "../../services/tts/EdgeTtsClient";
import { TTSManager } from "../../services/tts/TTSManager";
import { SpeechOutput } from "../../services/tts/SpeechOutput";
import { BrowserAudioInput } from "./BrowserAudioInput";
import { BrowserMicrophoneSession } from "../../services/audio/BrowserMicrophoneSession";

export interface BrowserTerminalOptions {
  speechCallbacks: TerminalSpeechCallbacks;
  listeningCallbacks: TerminalListeningCallbacks;
  microphoneSession?: BrowserMicrophoneSession;
}

/** 浏览器终端能力工厂：语音输出与麦克风采集均属于终端本地能力。 */
export function createBrowserTerminalCapabilities(
  options: BrowserTerminalOptions,
): TerminalCapabilities {
  const edgeTts = new EdgeTtsClient();
  const ttsManager = new TTSManager([edgeTts], edgeTts.id);
  const speech = new SpeechOutput(ttsManager, options.speechCallbacks);
  const listening = new BrowserAudioInput(options.listeningCallbacks, options.microphoneSession);

  return {
    speech,
    listening,
    async dispose() {
      await Promise.all([speech.dispose(), listening.dispose()]);
    },
  };
}
