import type { ModelProvider } from "./model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent, ModelUsage } from "./model.types.js";
import { ModelProviderError } from "./model.error.js";

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface DeepSeekAdapterConfig {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly modelId: string;
  readonly maxResponseBytes?: number;
}

export type FetchLike = typeof fetch;

interface DeepSeekUsage {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
  prompt_cache_hit_tokens?: unknown;
  prompt_cache_miss_tokens?: unknown;
  completion_tokens_details?: { reasoning_tokens?: unknown } | null;
}

interface DeepSeekCompletion {
  id?: unknown;
  model?: unknown;
  choices?: Array<{
    message?: { content?: unknown };
    finish_reason?: unknown;
  }>;
  usage?: DeepSeekUsage | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeUsage(value: unknown): ModelUsage {
  if (!isRecord(value)) {
    return {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      cacheHitInputTokens: null,
      cacheMissInputTokens: null,
      reasoningTokens: null
    };
  }
  const details = isRecord(value.completion_tokens_details) ? value.completion_tokens_details : null;
  return {
    inputTokens: tokenCount(value.prompt_tokens),
    outputTokens: tokenCount(value.completion_tokens),
    totalTokens: tokenCount(value.total_tokens),
    cacheHitInputTokens: tokenCount(value.prompt_cache_hit_tokens),
    cacheMissInputTokens: tokenCount(value.prompt_cache_miss_tokens),
    reasoningTokens: tokenCount(details?.reasoning_tokens)
  };
}

async function readBoundedText(response: Response, limit: number): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw new ModelProviderError("response_invalid", "Model provider response exceeded the configured size limit");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw new ModelProviderError("response_invalid", "Model provider response exceeded the configured size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}

function classifyHttpError(status: number): ModelProviderError {
  if (status === 401 || status === 403) {
    return new ModelProviderError("authentication_error", "Model provider authentication failed", status);
  }
  if (status === 429) {
    return new ModelProviderError("rate_limited", "Model provider rate limit reached", status);
  }
  if (status >= 500) {
    return new ModelProviderError("provider_unavailable", "Model provider is temporarily unavailable", status);
  }
  if (status >= 400) {
    return new ModelProviderError("request_rejected", "Model provider rejected the request", status);
  }
  return new ModelProviderError("unknown", "Model provider returned an unexpected HTTP status", status);
}

function safeBaseUrl(value: string | undefined): URL {
  let url: URL;
  try {
    url = new URL(value ?? DEFAULT_BASE_URL);
  } catch {
    throw new ModelProviderError("configuration_error", "DeepSeek base URL is invalid");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new ModelProviderError("configuration_error", "DeepSeek base URL must be a trusted HTTPS origin without credentials, query, or fragment");
  }
  return url;
}

export class DeepSeekAdapter implements ModelProvider {
  readonly providerId = "deepseek";
  private readonly apiKey: string | undefined;
  private readonly endpoint: string;
  private readonly modelId: string;
  private readonly maxResponseBytes: number;
  private readonly fetchImpl: FetchLike;

  constructor(config: DeepSeekAdapterConfig, fetchImpl: FetchLike = fetch) {
    if (typeof config.modelId !== "string" || config.modelId.trim().length === 0 || config.modelId.length > 128) {
      throw new ModelProviderError("configuration_error", "DeepSeek model ID is invalid");
    }
    const maxBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 16 * 1024 * 1024) {
      throw new ModelProviderError("configuration_error", "DeepSeek response size limit is invalid");
    }
    this.apiKey = config.apiKey?.trim() || undefined;
    this.endpoint = new URL("chat/completions", safeBaseUrl(config.baseUrl).toString().replace(/\/$/, "") + "/").toString();
    this.modelId = config.modelId;
    this.maxResponseBytes = maxBytes;
    this.fetchImpl = fetchImpl;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    if (request.stream) {
      throw new ModelProviderError("request_rejected", "Non-streaming generate requires stream=false");
    }
    if (!this.apiKey) {
      throw new ModelProviderError("configuration_error", "DeepSeek API key is not configured");
    }
    if (request.signal?.aborted) {
      throw new ModelProviderError("cancelled", "Model request was cancelled");
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = (): void => controller.abort(request.signal?.reason);
    request.signal?.addEventListener("abort", onCallerAbort, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Model request timed out"));
    }, request.timeoutMs);

    try {
      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            "content-type": "application/json"
          },
          body: JSON.stringify({
            model: this.modelId,
            messages: request.messages,
            max_tokens: request.maxOutputTokens,
            stream: false,
            thinking: { type: request.reasoning },
            ...(request.temperature === undefined ? {} : { temperature: request.temperature })
          }),
          signal: controller.signal
        });
      } catch {
        if (timedOut) throw new ModelProviderError("timeout", "Model request timed out");
        if (request.signal?.aborted) throw new ModelProviderError("cancelled", "Model request was cancelled");
        throw new ModelProviderError("provider_unavailable", "Unable to reach model provider");
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw classifyHttpError(response.status);
      }

      const raw = await readBoundedText(response, this.maxResponseBytes);
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new ModelProviderError("response_invalid", "Model provider returned invalid JSON");
      }
      if (!isRecord(payload)) {
        throw new ModelProviderError("response_invalid", "Model provider response has an invalid shape");
      }
      const completion = payload as DeepSeekCompletion;
      const choice = Array.isArray(completion.choices) ? completion.choices[0] : undefined;
      if (!choice || !isRecord(choice.message) || typeof choice.message.content !== "string") {
        throw new ModelProviderError("response_invalid", "Model provider response did not contain assistant text");
      }

      return {
        requestId: request.requestId,
        provider: this.providerId,
        model: typeof completion.model === "string" ? completion.model : this.modelId,
        providerResponseId: typeof completion.id === "string" ? completion.id : null,
        text: choice.message.content,
        finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : null,
        usage: normalizeUsage(completion.usage),
        durationMs: Date.now() - startedAt
      };
    } catch (error) {
      if (error instanceof ModelProviderError) throw error;
      if (timedOut) throw new ModelProviderError("timeout", "Model request timed out");
      if (request.signal?.aborted) throw new ModelProviderError("cancelled", "Model request was cancelled");
      throw new ModelProviderError("unknown", "Model request failed unexpectedly");
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  async *stream(_request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    throw new ModelProviderError("configuration_error", "DeepSeek streaming is not implemented yet");
  }
}
