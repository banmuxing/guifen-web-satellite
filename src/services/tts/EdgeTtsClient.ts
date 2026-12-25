import type { TTSProvider } from "./TTSProvider";

export interface EdgeTtsOptions {
  endpoint?: string;
  model?: string;
  voice?: string;
  speed?: number;
}

/** Edge-TTS HTTP 客户端；不负责音频设备和播放状态。 */
export class EdgeTtsClient implements TTSProvider {
  readonly id = "edge-tts";
  readonly name = "Microsoft Edge-TTS";

  constructor(private readonly options: EdgeTtsOptions = {}) {}

  async synthesize(text: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    const response = await fetch(this.options.endpoint ?? "/edge-tts/v1/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: this.options.model ?? "tts-1",
        input: text,
        voice: this.options.voice ?? "zh-CN-XiaoxiaoNeural",
        response_format: "mp3",
        speed: this.options.speed ?? 1,
      }),
    });

    if (!response.ok) throw new Error(`语音接口返回 HTTP ${response.status}`);
    return response.arrayBuffer();
  }
}
