import type { ModelProvider } from "./model.provider.js";
import type { ModelCitation, ModelResearchSource, ModelRequest, ModelResponse, ModelStreamEvent, ModelUsage } from "./model.types.js";
import { normalizeDeepSeekDsmlToolCalls, normalizeModelToolCalls, serializeModelMessages } from "./model.tool-calls.js";
import { ModelProviderError } from "./model.error.js";
import { ServerSentEventDecoder } from "./sse.decoder.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface DeepSeekAdapterConfig {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly modelId: string;
  readonly maxResponseBytes?: number;
}

export type FetchLike = typeof fetch;

interface DeepSeekCompletion {
  id?: unknown;
  model?: unknown;
  choices?: Array<{
    message?: { content?: unknown; tool_calls?: unknown; annotations?: unknown; server_tool_calls?: unknown };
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

function normalizeCitations(value: unknown, answerText: string): readonly ModelCitation[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const citations: ModelCitation[] = [];
  const answerLength = Array.from(answerText).length;
  for (const item of value) {
    if (!isRecord(item) || item.type !== "url_citation" || !isRecord(item.url_citation) ||
        typeof item.url_citation.url !== "string") continue;
    try {
      if (item.url_citation.url.length > 2_048) continue;
      const url = validatePublicHttpsUrl(item.url_citation.url);
      if (seen.has(url.toString())) continue;
      seen.add(url.toString());
      const citation: ModelCitation = {
        url: url.toString(),
        title: typeof item.url_citation.title === "string" ? item.url_citation.title.slice(0, 160) : null,
        ...(Number.isSafeInteger(item.url_citation.start_index) && Number.isSafeInteger(item.url_citation.end_index) &&
          (item.url_citation.start_index as number) >= 0 &&
          (item.url_citation.end_index as number) > (item.url_citation.start_index as number) &&
          (item.url_citation.end_index as number) <= answerLength
          ? { startIndex: item.url_citation.start_index as number, endIndex: item.url_citation.end_index as number }
          : {})
      };
      citations.push(citation);
      if (citations.length >= 12) break;
    } catch {
      continue;
    }
  }
  return citations;
}

function safeResearchUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    return validatePublicHttpsUrl(value).toString();
  } catch {
    return null;
  }
}

function normalizeResearchSources(value: unknown): readonly ModelResearchSource[] {
  if (!Array.isArray(value)) return [];
  const sources = new Map<string, ModelResearchSource>();
  for (const step of value) {
    if (!isRecord(step) || !Array.isArray(step.calls)) continue;
    for (const rawCall of step.calls) {
      if (!isRecord(rawCall) || rawCall.status !== "completed") continue;
      if (Array.isArray(rawCall.sources)) {
        for (const rawSource of rawCall.sources) {
          if (!isRecord(rawSource)) continue;
          const url = safeResearchUrl(rawSource.url);
          if (!url || sources.has(url)) continue;
          sources.set(url, {
            url,
            title: typeof rawSource.title === "string" ? rawSource.title.slice(0, 200) : null,
            sourceType: "search",
            snippet: typeof rawSource.snippet === "string" ? rawSource.snippet.slice(0, 600) : null,
            siteName: typeof rawSource.site_name === "string" ? rawSource.site_name.slice(0, 120) : null,
            publishedAt: typeof rawSource.published_at === "string"
              ? rawSource.published_at.slice(0, 80)
              : typeof rawSource.page_age === "string" ? rawSource.page_age.slice(0, 80) : null
          });
          if (sources.size >= 24) break;
        }
      }
      if (sources.size < 24 && isRecord(rawCall.page)) {
        const url = safeResearchUrl(rawCall.page.url);
        if (url && !sources.has(url)) {
          sources.set(url, {
            url,
            title: typeof rawCall.page.title === "string" ? rawCall.page.title.slice(0, 200) : null,
            sourceType: "page",
            snippet: null,
            siteName: null,
            publishedAt: typeof rawCall.page.published_at === "string" ? rawCall.page.published_at.slice(0, 80) : null
          });
        }
      }
      if (sources.size >= 24) break;
    }
    if (sources.size >= 24) break;
  }
  return [...sources.values()];
}

function normalizeProviderToolCalls(value: unknown): readonly import("./model.types.js").ModelProviderToolCallSummary[] {
  if (!Array.isArray(value)) return [];
  const output: import("./model.types.js").ModelProviderToolCallSummary[] = [];
  for (const step of value.slice(0, 8)) {
    if (!isRecord(step) || !Array.isArray(step.calls)) continue;
    for (const call of step.calls.slice(0, 16)) {
      if (!isRecord(call) || typeof call.type !== "string" ||
          !/^deepseek_[a-z0-9_]{1,64}$/.test(call.type)) continue;
      const kind = typeof call.kind === "string" && /^[a-z0-9_]{1,40}$/.test(call.kind) ? call.kind : null;
      const status = typeof call.status === "string" && /^[a-z0-9_]{1,40}$/.test(call.status) ? call.status : null;
      const sourceCount = Array.isArray(call.sources) ? Math.min(call.sources.length, 100) : 0;
      output.push({ type: call.type, kind, status, sourceCount });
      if (output.length >= 32) return output;
    }
  }
  return output;
}

function normalizeUsage(value: unknown): ModelUsage {
  if (!isRecord(value)) return emptyUsage();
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

export class DeepSeekAdapter implements ModelProvider {
  readonly providerId = "deepseek";
  readonly supportsNativeWebSearch = true;
  private readonly apiKey: string | undefined;
  private readonly endpoint: string;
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
    if (request.webSearch && request.model !== "deepseek-flash") {
      throw new ModelProviderError("request_rejected", "DeepSeek native web search requires deepseek-flash");
    }
    if (request.webSearch && request.tools?.length) {
      throw new ModelProviderError("request_rejected", "DeepSeek native web tools cannot be combined with client function tools");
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
          ...(request.webSearch
            ? {
                tools: [
                  { type: "deepseek_web_search" },
                  { type: "deepseek_read_url" }
                ],
                safety_check: { level: "high" }
              }
            : request.tools?.length ? { tools: request.tools, tool_choice: "auto" } : {}),
          max_tokens: request.maxOutputTokens,
          stream: false,
          thinking: { type: request.webSearch ? "disabled" : request.reasoning },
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
      const completion = payload as DeepSeekCompletion;
      const choice = Array.isArray(completion.choices) ? completion.choices[0] : undefined;
      if (!choice || !isRecord(choice.message)) {
        throw new ModelProviderError("response_invalid", "Model provider response did not contain an assistant message");
      }
      let toolCalls;
      try {
        const jsonToolCalls = normalizeModelToolCalls(choice.message.tool_calls);
        const content = typeof choice.message.content === "string" ? choice.message.content : "";
        const dsmlToolCalls = normalizeDeepSeekDsmlToolCalls(
          content,
          new Set((request.tools ?? []).map(tool => tool.function.name)),
          request.requestId,
          request.allowUnexposedToolCalls === true
        );
        if (jsonToolCalls.length > 0 && dsmlToolCalls !== null) {
          throw new Error("MODEL_TOOL_CALL_FORMAT_AMBIGUOUS");
        }
        toolCalls = jsonToolCalls.length > 0 ? jsonToolCalls : dsmlToolCalls ?? [];
      } catch (error) {
        // Keep only a bounded parser reason; never retain provider payloads or arguments.
        const diagnosticCode = error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message)
          ? error.message
          : "MODEL_TOOL_CALL_PARSE_UNKNOWN";
        throw new ModelProviderError(
          "response_invalid",
          "Model provider returned invalid tool calls",
          null,
          diagnosticCode
        );
      }
      const contentText = typeof choice.message.content === "string" ? choice.message.content : "";
      const hasDsmlCalls = toolCalls.length > 0 &&
        (contentText.includes("<｜DSML｜") || contentText.includes("<｜｜DSML｜｜"));
      const dsmlStart = hasDsmlCalls
        ? Math.min(...[
            contentText.indexOf("<｜DSML｜"),
            contentText.indexOf("<｜｜DSML｜｜")
          ].filter(index => index >= 0))
        : -1;
      // Keep harmless lead-in prose as assistant context, but never expose the
      // DSML protocol payload as user-facing text.
      const text = typeof choice.message.content === "string"
        ? hasDsmlCalls ? contentText.slice(0, dsmlStart).trim() : choice.message.content
        : choice.message.content === null && toolCalls.length > 0 ? "" : null;
      const citations = normalizeCitations(choice.message.annotations, text ?? "");
      const researchSources = normalizeResearchSources(choice.message.server_tool_calls);
      const providerToolCalls = normalizeProviderToolCalls(choice.message.server_tool_calls);
      if (choice.finish_reason === "length" && toolCalls.length > 0) {
        throw new ModelProviderError(
          "response_invalid",
          "Model provider returned truncated tool calls",
          null,
          "MODEL_TOOL_CALLS_TRUNCATED"
        );
      }
      if (choice.finish_reason === "tool_calls" && toolCalls.length === 0 && providerToolCalls.length === 0) {
        throw new ModelProviderError(
          "response_invalid",
          "Model provider returned invalid tool calls",
          null,
          "MODEL_TOOL_CALLS_MISSING"
        );
      }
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
        usage: normalizeUsage(completion.usage),
        durationMs: Date.now() - startedAt,
        ...(toolCalls.length === 0 ? {} : { toolCalls }),
        ...(citations.length === 0 ? {} : { citations }),
        ...(researchSources.length === 0 ? {} : { researchSources }),
        ...(providerToolCalls.length === 0 ? {} : { providerToolCalls })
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
      yield { type: "failed", requestId: request.requestId, kind: "configuration_error", message: "DeepSeek API key is not configured" };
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
        usage = normalizeUsage(payload.usage);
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
        max_tokens: request.maxOutputTokens,
        stream: true,
        stream_options: { include_usage: true },
        thinking: { type: request.reasoning },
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
