import type { ModelProvider } from "./model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent, ModelUsage } from "./model.types.js";
import { normalizeModelToolCalls, serializeModelMessages } from "./model.tool-calls.js";
import { ModelProviderError } from "./model.error.js";
import { ServerSentEventDecoder } from "./sse.decoder.js";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface OpenAICompatibleAdapterConfig {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly modelId: string;
  readonly providerId: "openai" | "gemini";
  readonly maxResponseBytes?: number;
}

export type FetchLike = typeof fetch;

interface OpenAICompatibleCompletion {
  id?: unknown;
  model?: unknown;
  choices?: Array<{
    message?: { content?: unknown; tool_calls?: unknown };
    delta?: { content?: unknown };
    finish_reason?: unknown;
  }>;
  usage?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function emptyUsage(): ModelUsage {
  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    cacheHitInputTokens: null,
    cacheMissInputTokens: null,
    reasoningTokens: null
  };
}

function normalizeUsage(value: unknown, providerId: "openai" | "gemini"): ModelUsage {
  if (!isRecord(value)) return emptyUsage();
  const details = isRecord(value.completion_tokens_details) ? value.completion_tokens_details : null;
  const promptDetails = isRecord(value.prompt_tokens_details) ? value.prompt_tokens_details : null;
  const inputTokens = tokenCount(value.prompt_tokens);
  const cacheHitInputTokens = tokenCount(value.prompt_cache_hit_tokens) ?? tokenCount(promptDetails?.cached_tokens);
  const explicitCacheMiss = tokenCount(value.prompt_cache_miss_tokens);
  const cacheMissInputTokens = explicitCacheMiss ?? (inputTokens !== null && cacheHitInputTokens !== null && cacheHitInputTokens <= inputTokens ? inputTokens - cacheHitInputTokens : null);
  const outputTokens = tokenCount(value.completion_tokens);
  const totalTokens = tokenCount(value.total_tokens);
  const explicitReasoningTokens = tokenCount(details?.reasoning_tokens);
  const reasoningTokens = explicitReasoningTokens ?? (
    providerId === "gemini" && inputTokens !== null && outputTokens !== null &&
    totalTokens !== null && totalTokens >= inputTokens + outputTokens
      ? totalTokens - inputTokens - outputTokens
      : null
  );
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cacheHitInputTokens,
    cacheMissInputTokens,
    reasoningTokens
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
    throw new ModelProviderError("configuration_error", "OpenAI-compatible provider base URL is invalid");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new ModelProviderError("configuration_error", "OpenAI-compatible provider base URL must be a trusted HTTPS origin without credentials, query, or fragment");
  }
  return url;
}

function failedEvent(requestId: string, error: unknown, timedOut: boolean, cancelled: boolean): ModelStreamEvent {
  if (timedOut) {
    return { type: "failed", requestId, kind: "timeout", message: "Model request timed out" };
  }
  if (cancelled) {
    return { type: "failed", requestId, kind: "cancelled", message: "Model request was cancelled" };
  }
  if (error instanceof ModelProviderError) {
    return { type: "failed", requestId, kind: error.kind, message: error.message };
  }
  return { type: "failed", requestId, kind: "unknown", message: "Model request failed unexpectedly" };
}

export class OpenAICompatibleAdapter implements ModelProvider {
  readonly providerId: "openai" | "gemini";
  private readonly apiKey: string | undefined;
  private readonly endpoint: string;
  private readonly maxResponseBytes: number;
  private readonly fetchImpl: FetchLike;

  constructor(config: OpenAICompatibleAdapterConfig, fetchImpl: FetchLike = fetch) {
    if (config.providerId !== "openai" && config.providerId !== "gemini") {
      throw new ModelProviderError("configuration_error", "OpenAI-compatible provider ID is invalid");
    }
    if (typeof config.modelId !== "string" || config.modelId.trim().length === 0 || config.modelId.length > 128) {
      throw new ModelProviderError("configuration_error", "OpenAI-compatible provider model ID is invalid");
    }
    const maxBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 16 * 1024 * 1024) {
      throw new ModelProviderError("configuration_error", "OpenAI-compatible provider response size limit is invalid");
    }
    this.providerId = config.providerId;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.endpoint = new URL("chat/completions", safeBaseUrl(config.baseUrl).toString().replace(/\/$/, "") + "/").toString();
    this.maxResponseBytes = maxBytes;
    this.fetchImpl = fetchImpl;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    if (request.stream) {
      throw new ModelProviderError("request_rejected", "Non-streaming generate requires stream=false");
    }
    if (request.webSearch) {
      throw new ModelProviderError("request_rejected", "Native web search is not supported by this provider");
    }
    if (!this.apiKey) {
      throw new ModelProviderError("configuration_error", "OpenAI-compatible provider API key is not configured");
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
        const body = JSON.stringify({
          model: request.model,
          messages: serializeModelMessages(request.messages),
          ...(request.tools?.length ? { tools: request.tools, tool_choice: "auto" } : {}),
          reasoning_effort: request.reasoning === "disabled" ? "none" : "medium",
          ...(this.providerId === "openai" ? { max_completion_tokens: request.maxOutputTokens } : { max_tokens: request.maxOutputTokens }),
          stream: false,
          ...(request.temperature === undefined ? {} : { temperature: request.temperature })
        });
        try { request.audit?.onDispatch(body); } catch { /* Best-effort audit only. */ }
        response = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            "content-type": "application/json"
          },
          body,
          signal: controller.signal
        });
        try { request.audit?.onHttpResponse(response.status); } catch { /* Best-effort audit only. */ }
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
      const completion = payload as OpenAICompatibleCompletion;
      const choice = Array.isArray(completion.choices) ? completion.choices[0] : undefined;
      if (!choice || !isRecord(choice.message)) {
        throw new ModelProviderError("response_invalid", "Model provider response did not contain an assistant message");
      }
      let toolCalls;
      try {
        toolCalls = normalizeModelToolCalls(choice.message.tool_calls);
      } catch {
        throw new ModelProviderError("response_invalid", "Model provider returned invalid tool calls");
      }
      const text = typeof choice.message.content === "string"
        ? choice.message.content
        : choice.message.content === null && toolCalls.length > 0 ? "" : null;
      if (text === null || (!text.trim() && toolCalls.length === 0)) {
        throw new ModelProviderError("response_invalid", "Model provider response did not contain assistant text or tool calls");
      }

      return {
        requestId: request.requestId,
        provider: this.providerId,
        model: typeof completion.model === "string" ? completion.model : request.model,
        providerResponseId: typeof completion.id === "string" ? completion.id : null,
        text,
        finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : null,
        usage: normalizeUsage(completion.usage, this.providerId),
        durationMs: Date.now() - startedAt,
        ...(toolCalls.length === 0 ? {} : { toolCalls })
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

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    if (!request.stream) {
      yield { type: "failed", requestId: request.requestId, kind: "request_rejected", message: "Streaming requires stream=true" };
      return;
    }
    if (request.tools?.length || request.webSearch) {
      yield { type: "failed", requestId: request.requestId, kind: "request_rejected", message: "Tool calls and native web search require non-streaming generation" };
      return;
    }
    if (!this.apiKey) {
      yield { type: "failed", requestId: request.requestId, kind: "configuration_error", message: "OpenAI-compatible provider API key is not configured" };
      return;
    }
    if (request.signal?.aborted) {
      yield { type: "failed", requestId: request.requestId, kind: "cancelled", message: "Model request was cancelled" };
      return;
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    let completed = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const onCallerAbort = (): void => controller.abort(request.signal?.reason);
    request.signal?.addEventListener("abort", onCallerAbort, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Model request timed out"));
    }, request.timeoutMs);

    let responseId: string | null = null;
    let responseModel = request.model;
    let finishReason: string | null = null;
    let usage: ModelUsage = emptyUsage();
    let receivedUsage = false;
    let receivedDone = false;
    const decoder = new TextDecoder();
    const sse = new ServerSentEventDecoder();

    const consumeData = (data: string): { done: boolean; deltas: string[] } => {
      if (data.trim() === "[DONE]") return { done: true, deltas: [] };
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new ModelProviderError("response_invalid", "Model provider returned invalid SSE JSON");
      }
      if (!isRecord(payload)) {
        throw new ModelProviderError("response_invalid", "Model provider returned an invalid SSE event");
      }
      if (typeof payload.id === "string") responseId = payload.id;
      if (typeof payload.model === "string") responseModel = payload.model;
      if (isRecord(payload.usage)) {
        usage = normalizeUsage(payload.usage, this.providerId);
        receivedUsage = true;
      }
      const choice = Array.isArray(payload.choices) && isRecord(payload.choices[0]) ? payload.choices[0] : null;
      if (choice) {
        if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
        const delta = isRecord(choice.delta) ? choice.delta : null;
        if (typeof delta?.content === "string" && delta.content.length > 0) {
          return { done: false, deltas: [delta.content] };
        }
      }
      return { done: false, deltas: [] };
    };

    try {
      const body = JSON.stringify({
        model: request.model,
        messages: serializeModelMessages(request.messages),
        reasoning_effort: request.reasoning === "disabled" ? "none" : "medium",
        ...(this.providerId === "openai" ? { max_completion_tokens: request.maxOutputTokens } : { max_tokens: request.maxOutputTokens }),
        stream: true,
        ...(this.providerId === "openai" ? { stream_options: { include_usage: true } } : {}),
        ...(request.temperature === undefined ? {} : { temperature: request.temperature })
      });
      try { request.audit?.onDispatch(body); } catch { /* Best-effort audit only. */ }
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
          accept: "text/event-stream"
        },
        body,
        signal: controller.signal
      });
      try { request.audit?.onHttpResponse(response.status); } catch { /* Best-effort audit only. */ }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw classifyHttpError(response.status);
      }
      if (!response.body) {
        throw new ModelProviderError("response_invalid", "Model provider returned an empty stream");
      }
      const declaredLength = response.headers.get("content-length");
      if (declaredLength !== null && Number(declaredLength) > this.maxResponseBytes) {
        await response.body.cancel().catch(() => undefined);
        throw new ModelProviderError("response_invalid", "Model provider response exceeded the configured size limit");
      }

      reader = response.body.getReader();
      let totalBytes = 0;
      let stopReading = false;
      while (!stopReading) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > this.maxResponseBytes) {
          throw new ModelProviderError("response_invalid", "Model provider response exceeded the configured size limit");
        }
        const frames = sse.push(decoder.decode(value, { stream: true }));
        for (const data of frames) {
          const parsed = consumeData(data);
          for (const delta of parsed.deltas) {
            yield { type: "text_delta", requestId: request.requestId, text: delta };
          }
          if (parsed.done) {
            receivedDone = true;
            stopReading = true;
            break;
          }
        }
      }

      if (!receivedDone && !stopReading) {
        const tail = decoder.decode();
        const finalFrames = [...sse.push(tail), ...sse.finish()];
        for (const data of finalFrames) {
          const parsed = consumeData(data);
          for (const delta of parsed.deltas) {
            yield { type: "text_delta", requestId: request.requestId, text: delta };
          }
          if (parsed.done) {
            receivedDone = true;
            break;
          }
        }
      }

      if (!receivedDone) {
        throw new ModelProviderError("response_invalid", "Model provider stream ended without a [DONE] marker");
      }
      await reader.cancel().catch(() => undefined);
      completed = true;
      yield {
        type: "completed",
        requestId: request.requestId,
        provider: this.providerId,
        model: responseModel,
        providerResponseId: responseId,
        finishReason,
        usage: receivedUsage ? usage : emptyUsage(),
        durationMs: Date.now() - startedAt
      };
    } catch (error) {
      yield failedEvent(request.requestId, error, timedOut, request.signal?.aborted ?? false);
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onCallerAbort);
      if (!completed) controller.abort();
      if (reader) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    }
  }
}
