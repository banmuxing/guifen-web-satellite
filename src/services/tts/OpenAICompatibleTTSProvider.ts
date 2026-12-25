import type { TTSProvider } from "./TTSProvider";

export interface OpenAICompatibleTTSOptions {
  id: string;
  name: string;
  endpoint: string;
  model?: string;
  voice?: string;
  speed?: number;
  responseFormat?: "mp3" | "wav";
  fetcher?: typeof fetch;
}

/** OpenAI Audio Speech-compatible transport; provider-specific semantics stay behind this adapter. */
export class OpenAICompatibleTTSProvider implements TTSProvider {
  readonly id: string;
  readonly name: string;
  private readonly fetcher: typeof fetch;
  private readonly options: OpenAICompatibleTTSOptions;

  constructor(options: OpenAICompatibleTTSOptions) {
    this.options = options;
    this.id = options.id;
    this.name = options.name;
    this.fetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  }

  async synthesize(text: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    if (!text.trim()) throw new Error("TTS 输入文本不能为空");
    const responseFormat = this.options.responseFormat ?? "mp3";
    const body: Record<string, string | number> = { input: text, response_format: responseFormat, speed: this.options.speed ?? 1 };
    if (this.options.model) body.model = this.options.model;
    if (this.options.voice) body.voice = this.options.voice;

    const response = await this.fetcher(this.options.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: responseFormat === "wav" ? "audio/wav, application/octet-stream" : "audio/mpeg, application/octet-stream",
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(`TTS 请求失败（HTTP ${response.status}）`);
    if ((response.headers.get("content-type") ?? "").includes("json")) {
      throw new Error("TTS 服务返回了 JSON 而不是音频；请核对接口兼容性与模型配置");
    }
    const audio = await response.arrayBuffer();
    if (audio.byteLength === 0) throw new Error("TTS 服务返回的音频为空");
    return audio;
  }
}
