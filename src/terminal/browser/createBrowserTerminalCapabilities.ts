import type { TerminalCapabilities, TerminalSpeechCallbacks } from "../../core/TerminalCapabilities";
import { EdgeTtsClient } from "../../services/tts/EdgeTtsClient";
import { SpeechOutput } from "../../services/tts/SpeechOutput";

export interface BrowserTerminalOptions {
  speechCallbacks: TerminalSpeechCallbacks;
}

/**
 * 创建浏览器终端当前可用的本地能力。
 *
 * 具体 TTS 服务和浏览器音频播放细节封装在终端实现内部，
 * 页面只依赖 TerminalCapabilities 契约。
 */
export function createBrowserTerminalCapabilities(
  options: BrowserTerminalOptions,
): TerminalCapabilities {
  const speech = new SpeechOutput(new EdgeTtsClient(), options.speechCallbacks);

  return {
    speech,
    async dispose() {
      await speech.dispose();
    },
  };
}
