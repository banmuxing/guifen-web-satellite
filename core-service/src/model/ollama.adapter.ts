import type { ModelProvider } from "./model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent, ModelUsage } from "./model.types.js";
import { normalizeModelToolCalls, serializeModelMessages } from "./model.tool-calls.js";
import { ModelProviderError } from "./model.error.js";
import { ServerSentEventDecoder } from "./sse.decoder.js";
import type { FetchLike } from "./deepseek.adapter.js";

export const DEFAULT_OLLAMA_BASE_URL = "http://192.168.0.232:11434/v1";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_STREAM_BYTES = 8 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function emptyUsage(): ModelUsage {
  return { inputTokens: null, outputTokens: null, totalTokens: null, cacheHitInputTokens: null, cacheMissInputTokens: null, reasoningTokens: null };
}
function normalizeUsage(value: unknown): ModelUsage {
  if (!isRecord(value)) return emptyUsage();
  const inputTokens = count(value.prompt_tokens) ?? count(value.prompt_eval_count);
  const outputTokens = count(value.completion_tokens) ?? count(value.eval_count);
  return { inputTokens, outputTokens,
    totalTokens: count(value.total_tokens) ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null),
    cacheHitInputTokens: null, cacheMissInputTokens: null, reasoningTokens: null };
}
function validateBaseUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new ModelProviderError("configuration_error", "OLLAMA_BASE_URL is invalid"); }
  if (url.protocol !== "http:" || url.hostname !== "192.168.0.232" || url.port !== "11434" ||
      url.pathname.replace(/\/$/, "") !== "/v1" || url.username || url.password || url.search || url.hash) {
    throw new ModelProviderError("configuration_error", "OLLAMA_BASE_URL must use the approved Ollama LAN endpoint");
  }
  return url;
}
async function readBoundedText(response: Response, limit: number): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw new ModelProviderError("response_invalid", "Ollama response exceeded the configured size limit");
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
        throw new ModelProviderError("response_invalid", "Ollama response exceeded the configured size limit");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(joined);
}

const MAX_ERROR_BODY_BYTES = 4 * 1024;

function diagnosticText(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) {
      const parts: string[] = [];
      const add = (value: unknown): void => {
        if (typeof value === "string") parts.push(value.slice(0, 1_024));
      };
      add(parsed.message); add(parsed.code); add(parsed.type);
      if (typeof parsed.error === "string") add(parsed.error);
      else if (isRecord(parsed.error)) {
        add(parsed.error.message); add(parsed.error.code); add(parsed.error.type);
      }
      if (parts.length) return parts.join(" ").toLowerCase();
    }
  } catch { /* Some Ollama-compatible servers return plain text errors. */ }
  return body.slice(0, 2_048).toLowerCase();
}

function classifyErrorBody(status: number, body: string): string {
  const value = diagnosticText(body);
  let category = "UNCLASSIFIED";
  if (!value.trim()) category = "EMPTY";
  else if (/(context.{0,40}(length|window|size|limit)|n_ctx|maximum.{0,20}(context|token)|prompt.{0,30}(too long|exceed)|input.{0,30}(too long|exceed))/.test(value)) {
    category = "CONTEXT_LENGTH";
  } else if (/(tool|function).{0,100}(schema|parameter|definition|unsupported|invalid|validat)|(schema|parameter).{0,100}(tool|function)/.test(value)) {
    category = "TOOL_SCHEMA";
  } else if (/(template|chat.?template|renderer)/.test(value)) category = "TEMPLATE";
  else if (/(model).{0,50}(not found|does not exist|unknown)/.test(value)) category = "MODEL_NOT_FOUND";
  else if (/(out of memory|insufficient memory|cuda out of memory|resource exhausted)/.test(value)) category = "RESOURCE_LIMIT";
  else if (/(invalid request|unknown field|unsupported parameter|invalid parameter|bad request)/.test(value)) category = "INVALID_REQUEST";
  return `OLLAMA_HTTP_${status}_${category}`;
}

async function readOllamaErrorCode(response: Response): Promise<string> {
  try {
    const body = await readBoundedText(response, MAX_ERROR_BODY_BYTES);
    return classifyErrorBody(response.status, body);
  } catch {
    return "OLLAMA_ERROR_BODY_UNREADABLE";
  }
}
\nfunction classifyStatus(status: number, diagnosticCode: string): ModelProviderError {
  if (status === 401 || status === 403) return new ModelProviderError("authentication_error", "Ollama rejected the request", status, diagnosticCode);
  if (status === 429) return new ModelProviderError("rate_limited", "Ollama is busy", status, diagnosticCode);
  if (status >= 500) return new ModelProviderError("provider_unavailable", "Ollama is temporarily unavailable", status, diagnosticCode);
  if (status >= 400) return new ModelProviderError("request_rejected", "Ollama rejected the request", status, diagnosticCode);
  return new ModelProviderError("unknown", "Ollama returned an unexpected HTTP status", status, diagnosticCode);
}
function validateModelId(modelId: string): void {
  if (typeof modelId !== "string" || modelId.length < 1 || modelId.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(modelId)) {
    throw new ModelProviderError("configuration_error", "Ollama model ID is invalid");
  }
}
export interface OllamaProbeResult {
  readonly available: boolean;
  readonly version: string | null;
  readonly models: readonly string[];
}
export async function probeOllamaRuntime(baseUrl = DEFAULT_OLLAMA_BASE_URL, fetchImpl: FetchLike = fetch): Promise<OllamaProbeResult> {
  const url = validateBaseUrl(baseUrl);
  const root = new URL("/", url).toString().replace(/\/$/, "");
  const signal = AbortSignal.timeout(5_000);
  try {
    const [versionResponse, tagsResponse] = await Promise.all([
      fetchImpl(root + "/api/version", { method: "GET", headers: { accept: "application/json" }, signal, redirect: "error" }),
      fetchImpl(root + "/api/tags", { method: "GET", headers: { accept: "application/json" }, signal, redirect: "error" })
    ]);
    if (!versionResponse.ok || !tagsResponse.ok) {
      await versionResponse.body?.cancel().catch(() => undefined);
      await tagsResponse.body?.cancel().catch(() => undefined);
      return { available: false, version: null, models: [] };
    }
    const [versionText, tagsText] = await Promise.all([
      readBoundedText(versionResponse, 16 * 1024), readBoundedText(tagsResponse, 256 * 1024)
    ]);
    const versionPayload: unknown = JSON.parse(versionText);
    const tagsPayload: unknown = JSON.parse(tagsText);
    if (!isRecord(versionPayload) || typeof versionPayload.version !== "string" ||
        !isRecord(tagsPayload) || !Array.isArray(tagsPayload.models) || tagsPayload.models.length > 256) {
      return { available: false, version: null, models: [] };
    }
    const models = tagsPayload.models.flatMap((item: unknown) => {
      if (!isRecord(item) || typeof item.name !== "string" || item.name.length > 128) return [];
      return [item.name];
    });
    return { available: true, version: versionPayload.version.slice(0, 64), models };
  } catch { return { available: false, version: null, models: [] }; }
}
export class OllamaAdapter implements ModelProvider {
  readonly providerId = "ollama";
  private readonly endpoint: string;
  private readonly fetchImpl: FetchLike;
  constructor(config: { readonly baseUrl?: string; readonly modelId: string }, fetchImpl: FetchLike = fetch) {
    const base = validateBaseUrl(config.baseUrl ?? DEFAULT_OLLAMA_BASE_URL);
    validateModelId(config.modelId);
    this.endpoint = new URL("chat/completions", base.toString().replace(/\/$/, "") + "/").toString();
    this.fetchImpl = fetchImpl;
  }
  async generate(request: ModelRequest): Promise<ModelResponse> {
    if (request.stream) throw new ModelProviderError("request_rejected", "Non-streaming generate requires stream=false");
    if (request.webSearch) throw new ModelProviderError("request_rejected", "Ollama does not provide native web search");
    validateModelId(request.model);
    if (request.signal?.aborted) throw new ModelProviderError("cancelled", "Model request was cancelled");
    const startedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = (): void => controller.abort(request.signal?.reason);
    request.signal?.addEventListener("abort", onAbort, { once: true });
    const timeout = setTimeout(() => { timedOut = true; controller.abort(new Error("timeout")); }, request.timeoutMs);
    try {
      const body = JSON.stringify({
        model: request.model, messages: serializeModelMessages(request.messages),
        ...(request.tools?.length ? { tools: request.tools, tool_choice: "auto" } : {}),
        max_tokens: request.maxOutputTokens, reasoning_effort: request.reasoning === "disabled" ? "none" : "medium", stream: false,
        ...(request.temperature === undefined ? {} : { temperature: request.temperature })
      });
      try { request.audit?.onDispatch(body); } catch { /* best effort */ }
      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
          body, signal: controller.signal, redirect: "error"
        });
      } catch {
        if (timedOut) throw new ModelProviderError("timeout", "Ollama request timed out");
        if (request.signal?.aborted) throw new ModelProviderError("cancelled", "Model request was cancelled");
        throw new ModelProviderError("provider_unavailable", "Unable to reach the configured Ollama host");
      }
      try { request.audit?.onHttpResponse(response.status); } catch { /* best effort */ }
      if (!response.ok) { throw classifyStatus(response.status, await readOllamaErrorCode(response)); }
      let payload: unknown;
      try { payload = JSON.parse(await readBoundedText(response, MAX_RESPONSE_BYTES)); }
      catch (error) {
        if (error instanceof ModelProviderError) throw error;
        throw new ModelProviderError("response_invalid", "Ollama returned invalid JSON");
      }
      if (!isRecord(payload) || !Array.isArray(payload.choices)) throw new ModelProviderError("response_invalid", "Ollama response shape is invalid");
      const choice = payload.choices[0];
      if (!isRecord(choice) || !isRecord(choice.message)) throw new ModelProviderError("response_invalid", "Ollama response did not contain an assistant message");
      let toolCalls;
      try { toolCalls = normalizeModelToolCalls(choice.message.tool_calls); }
      catch { throw new ModelProviderError("response_invalid", "Ollama returned invalid tool calls"); }
      const text = typeof choice.message.content === "string" ? choice.message.content :
        choice.message.content === null && toolCalls.length > 0 ? "" : null;
      if (text === null || (!text.trim() && toolCalls.length === 0)) throw new ModelProviderError("response_invalid", "Ollama response contained no assistant text or tool calls");
      const result: ModelResponse = {
        requestId: request.requestId, provider: this.providerId,
        model: typeof payload.model === "string" ? payload.model : request.model,
        providerResponseId: typeof payload.id === "string" ? payload.id : null,
        text, finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : null,
        usage: normalizeUsage(payload.usage), durationMs: Date.now() - startedAt,
        ...(toolCalls.length ? { toolCalls } : {})
      };
      try { request.audit?.onComplete(result); } catch { /* best effort */ }
      return result;
    } catch (error) {
      try { request.audit?.onFailure(error instanceof ModelProviderError ? error.kind : "unknown",
        error instanceof ModelProviderError ? error.diagnosticCode ?? undefined : undefined); } catch { /* best effort */ }
      if (error instanceof ModelProviderError) throw error;
      if (timedOut) throw new ModelProviderError("timeout", "Ollama request timed out");
      if (request.signal?.aborted) throw new ModelProviderError("cancelled", "Model request was cancelled");
      throw new ModelProviderError("unknown", "Ollama request failed unexpectedly");
    } finally {
      clearTimeout(timeout); request.signal?.removeEventListener("abort", onAbort);
    }
  }
  async *stream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    if (!request.stream || request.tools?.length || request.webSearch) {
      yield { type: "failed", requestId: request.requestId, kind: "request_rejected", message: "Ollama streaming supports text-only requests in this release" };
      return;
    }
    try { validateModelId(request.model); }
    catch {
      yield { type: "failed", requestId: request.requestId, kind: "request_rejected", message: "Ollama model ID is invalid" };
      return;
    }
    if (request.signal?.aborted) {
      yield { type: "failed", requestId: request.requestId, kind: "cancelled", message: "Model request was cancelled" };
      return;
    }
    const startedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const onAbort = (): void => controller.abort(request.signal?.reason);
    request.signal?.addEventListener("abort", onAbort, { once: true });
    const timeout = setTimeout(() => { timedOut = true; controller.abort(new Error("timeout")); }, request.timeoutMs);
    const decoder = new TextDecoder();
    const sse = new ServerSentEventDecoder();
    let responseId: string | null = null;
    let responseModel = request.model;
    let finishReason: string | null = null;
    let usage = emptyUsage();
    let receivedDone = false;
    let totalBytes = 0;
    const consume = (data: string): { done: boolean; deltas: string[] } => {
      if (data.trim() === "[DONE]") return { done: true, deltas: [] };
      let payload: unknown;
      try { payload = JSON.parse(data); }
      catch { throw new ModelProviderError("response_invalid", "Ollama returned invalid stream JSON"); }
      if (!isRecord(payload)) throw new ModelProviderError("response_invalid", "Ollama stream event shape is invalid");
      if (typeof payload.id === "string") responseId = payload.id;
      if (typeof payload.model === "string") responseModel = payload.model;
      if (isRecord(payload.usage)) usage = normalizeUsage(payload.usage);
      const choice = Array.isArray(payload.choices) ? payload.choices[0] : undefined;
      if (!isRecord(choice)) return { done: false, deltas: [] };
      if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
      const delta = isRecord(choice.delta) ? choice.delta : null;
      return { done: false, deltas: typeof delta?.content === "string" ? [delta.content] : [] };
    };
    try {
      const body = JSON.stringify({
        model: request.model, messages: serializeModelMessages(request.messages),
        max_tokens: request.maxOutputTokens, reasoning_effort: request.reasoning === "disabled" ? "none" : "medium", stream: true,
        ...(request.temperature === undefined ? {} : { temperature: request.temperature })
      });
      try { request.audit?.onDispatch(body); } catch { /* best effort */ }
      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" },
          body, signal: controller.signal, redirect: "error"
        });
      } catch {
        const kind = timedOut ? "timeout" : request.signal?.aborted ? "cancelled" : "provider_unavailable";
        yield { type: "failed", requestId: request.requestId, kind, message: kind === "timeout" ? "Ollama request timed out" : kind === "cancelled" ? "Model request was cancelled" : "Unable to reach the configured Ollama host" };
        return;
      }
      try { request.audit?.onHttpResponse(response.status); } catch { /* best effort */ }
      if (!response.ok) {
        const error = classifyStatus(response.status, await readOllamaErrorCode(response));
        try { request.audit?.onFailure(error.kind, error.diagnosticCode ?? undefined); } catch { /* best effort */ }
        yield { type: "failed", requestId: request.requestId, kind: error.kind, message: error.message };
        return;
      }
      if (!response.body) {
        yield { type: "failed", requestId: request.requestId, kind: "response_invalid", message: "Ollama returned an empty stream" };
        return;
      }
      reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_STREAM_BYTES) throw new ModelProviderError("response_invalid", "Ollama stream exceeded the configured size limit");
        for (const eventData of sse.push(decoder.decode(value, { stream: true }))) {
          const parsed = consume(eventData);
          if (parsed.done) { receivedDone = true; break; }
          for (const delta of parsed.deltas) yield { type: "text_delta", requestId: request.requestId, text: delta };
        }
        if (receivedDone) break;
      }
      if (!receivedDone) {
        const tail = decoder.decode();
        for (const eventData of [...sse.push(tail), ...sse.finish()]) {
          const parsed = consume(eventData);
          if (parsed.done) { receivedDone = true; break; }
          for (const delta of parsed.deltas) yield { type: "text_delta", requestId: request.requestId, text: delta };
        }
      }
      if (timedOut) throw new ModelProviderError("timeout", "Ollama request timed out");
      if (request.signal?.aborted) throw new ModelProviderError("cancelled", "Model request was cancelled");
      if (!receivedDone) throw new ModelProviderError("response_invalid", "Ollama stream ended without a completion marker");
      const completed: ModelStreamEvent = {
        type: "completed", requestId: request.requestId, provider: this.providerId, model: responseModel,
        providerResponseId: responseId, finishReason, usage, durationMs: Date.now() - startedAt
      };
      try { request.audit?.onComplete(completed); } catch { /* best effort */ }
      yield completed;
    } catch (error) {
      const kind = error instanceof ModelProviderError ? error.kind :
        timedOut ? "timeout" : request.signal?.aborted ? "cancelled" : "unknown";
      try { request.audit?.onFailure(kind, error instanceof ModelProviderError ? error.diagnosticCode ?? undefined : undefined); } catch { /* best effort */ }
      yield { type: "failed", requestId: request.requestId, kind, message: error instanceof ModelProviderError ? error.message : "Ollama stream failed unexpectedly" };
    } finally {
      clearTimeout(timeout); request.signal?.removeEventListener("abort", onAbort);
      if (reader) {
        try { await reader.cancel(); } catch { /* best effort */ }
        try { reader.releaseLock(); } catch { /* best effort */ }
      }
    }
  }
}
