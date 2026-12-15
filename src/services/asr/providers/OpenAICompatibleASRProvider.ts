import type { ASRProvider, ASRRequest, ASRResult } from "../ASRProvider";

export interface OpenAICompatibleASROptions {
  id: string;
  name: string;
  endpoint: string;
  model?: string;
  headers?: Record<string, string>;
}

/**
 * 兼容 OpenAI Audio Transcriptions 请求格式的 ASR Provider。
 * 适用于 Faster-Whisper 等提供兼容接口的服务。
 * 需要 API Key 的云服务应通过安全的服务端代理接入，不要把密钥写入浏览器。
 */
export class OpenAICompatibleASRProvider implements ASRProvider {
  readonly id: string;
  readonly name: string;

  constructor(private readonly options: OpenAICompatibleASROptions) {
    this.id = options.id;
    this.name = options.name;
  }

  async transcribe(request: ASRRequest): Promise<ASRResult> {
    const mimeType = request.audio.mimeType || "application/octet-stream";
    const extension = mimeType.includes("wav")
      ? "wav"
      : mimeType.includes("mp4")
        ? "m4a"
        : mimeType.includes("mpeg")
          ? "mp3"
          : mimeType.includes("ogg")
            ? "ogg"
            : "webm";
    const formData = new FormData();

    // Blob is created only at this concrete multipart HTTP transport boundary.
    const audioFile = new Blob([request.audio.bytes], { type: mimeType });
    formData.append("file", audioFile, `guifen-recording.${extension}`);
    formData.append("language", request.language || "zh");
    formData.append("response_format", "json");

    if (this.options.model) {
      formData.append("model", this.options.model);
    }

    const response = await fetch(this.options.endpoint, {
      method: "POST",
      headers: this.options.headers,
      body: formData,
      signal: request.signal,
    });

    if (!response.ok) {
      let detail = `ASR 请求失败（HTTP ${response.status}）`;

      try {
        const errorBody = await response.json() as { detail?: unknown; error?: { message?: unknown } };
        if (typeof errorBody.detail === "string") {
          detail = errorBody.detail;
        } else if (typeof errorBody.error?.message === "string") {
          detail = errorBody.error.message;
        }
      } catch {
        // 保留 HTTP 状态提示。
      }

      throw new Error(detail);
    }

    const result = await response.json() as {
      text?: unknown;
      language?: unknown;
      duration?: unknown;
    };

    if (typeof result.text !== "string") {
      throw new Error("ASR 服务返回的数据格式不正确：缺少 text 字段");
    }

    return {
      text: result.text,
      language: typeof result.language === "string" ? result.language : undefined,
      duration: typeof result.duration === "number" ? result.duration : undefined,
      provider: this.id,
    };
  }
}
