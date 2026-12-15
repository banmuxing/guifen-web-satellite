import type { TTSProvider } from "./TTSProvider";

const TTS_URL = "/edge-tts/v1/audio/speech";
const TTS_VOICE = "zh-CN-XiaoxiaoNeural";

/** Edge-TTS HTTP 客户端；不负责音频设备和播放状态。 */
export class EdgeTtsClient implements TTSProvider {
  readonly id = "edge-tts";
  readonly name = "Microsoft Edge-TTS";
  async synthesize(text: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    const response = await fetch(TTS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      signal,
      body: JSON.stringify({
        model: "tts-1",
        input: text,
        voice: TTS_VOICE,
        response_format: "mp3",
        speed: 1.0,
      }),
    });

    if (!response.ok) {
      throw new Error(`语音接口返回 HTTP ${response.status}`);
    }

    return response.arrayBuffer();
  }
}
