import type {
  TerminalCapabilities,
  TerminalListeningCallbacks,
  TerminalSpeechCallbacks,
} from "../../core/TerminalCapabilities";
import { EdgeTtsClient } from "../../services/tts/EdgeTtsClient";
import { SpeechOutput } from "../../services/tts/SpeechOutput";
import { BrowserAudioInput } from "./BrowserAudioInput";

export interface BrowserTerminalOptions {
  speechCallbacks: TerminalSpeechCallbacks;
  listeningCallbacks: TerminalListeningCallbacks;
}

/** 浏览器终端能力工厂：语音输出与麦克风采集均属于终端本地能力。 */
export function createBrowserTerminalCapabilities(
  options: BrowserTerminalOptions,
): TerminalCapabilities {
  const speech = new SpeechOutput(new EdgeTtsClient(), options.speechCallbacks);
  const listening = new BrowserAudioInput(options.listeningCallbacks);

  return {
    speech,
    listening,
    async dispose() {
      await Promise.all([speech.dispose(), listening.dispose()]);
    },
  };
}
