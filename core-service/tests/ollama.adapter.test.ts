import assert from "node:assert/strict";
import test from "node:test";
import { OllamaAdapter, probeOllamaRuntime } from "../src/model/ollama.adapter.js";
import { ModelProviderError } from "../src/model/model.error.js";
import type { ModelRequest } from "../src/model/model.types.js";
import type { FetchLike } from "../src/model/deepseek.adapter.js";

const baseRequest: ModelRequest = {
  requestId: "ollama-test-1", model: "qwen3.5:9b-q4_K_M",
  messages: [{ role: "user", content: "你好" }],
  maxOutputTokens: 256, reasoning: "disabled", stream: false, timeoutMs: 2_000
};
function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

test("Ollama adapter sends OpenAI-compatible requests without an API key and normalizes responses", async () => {
  let target = "";
  let init: RequestInit | undefined;
  const adapter = new OllamaAdapter({ modelId: baseRequest.model }, (async (input, options) => {
    target = String(input); init = options;
    return json({ id: "local-1", model: baseRequest.model,
      choices: [{ message: { content: "你好，我是本地模型。" }, finish_reason: "stop" }] });
  }) as FetchLike);
  const result = await adapter.generate(baseRequest);
  assert.equal(target, "http://192.168.0.232:11434/v1/chat/completions");
  assert.equal((init?.headers as Record<string, string>).authorization, undefined);
  const body = JSON.parse(String(init?.body));
  assert.equal(body.model, baseRequest.model);
  assert.equal(body.stream, false);
  assert.equal(body.reasoning_effort, "none");
  assert.equal(result.provider, "ollama");
  assert.equal(result.text, "你好，我是本地模型。");
  assert.deepEqual(result.usage, {
    inputTokens: null, outputTokens: null, totalTokens: null,
    cacheHitInputTokens: null, cacheMissInputTokens: null, reasoningTokens: null
  });
});

test("Ollama adapter normalizes function tool calls for Core's guarded execution loop", async () => {
  let body: Record<string, unknown> | undefined;
  const adapter = new OllamaAdapter({ modelId: baseRequest.model }, (async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return json({ choices: [{ message: { content: null, tool_calls: [{
      id: "call_1", type: "function", function: { name: "web_search", arguments: "{\"query\":\"ollama\"}" }
    }] }, finish_reason: "tool_calls" }] });
  }) as FetchLike);
  const tools = [{ type: "function" as const, function: {
    name: "web_search", description: "Search", parameters: { type: "object", properties: { query: { type: "string" } } }
  } }];
  const result = await adapter.generate({ ...baseRequest, tools });
  assert.deepEqual(body?.tools, tools);
  assert.equal(result.toolCalls?.[0]?.name, "web_search");
});

test("Ollama adapter parses text SSE and emits a completed event", async () => {
  const streamBody = [
    'data: {"id":"stream-1","model":"qwen3.5:9b-q4_K_M","choices":[{"delta":{"content":"你好"},"finish_reason":null}]}',
    'data: {"id":"stream-1","model":"qwen3.5:9b-q4_K_M","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}',
    "data: [DONE]", ""
  ].join("\n\n");
  const adapter = new OllamaAdapter({ modelId: baseRequest.model }, (async () =>
    new Response(streamBody, { headers: { "content-type": "text/event-stream" } })) as FetchLike);
  const events = [];
  for await (const event of adapter.stream({ ...baseRequest, stream: true })) events.push(event);
  assert.deepEqual(events.map(event => event.type), ["text_delta", "completed"]);
  assert.equal(events[0]?.type === "text_delta" ? events[0].text : "", "你好");
  assert.equal(events[1]?.type === "completed" ? events[1].usage.totalTokens : null, 5);
});

test("Ollama adapter rejects non-approved endpoints and malformed model IDs", () => {
  assert.throws(() => new OllamaAdapter({ baseUrl: "http://127.0.0.1:11434/v1", modelId: baseRequest.model }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "configuration_error");
  assert.throws(() => new OllamaAdapter({ modelId: "../other-service" }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "configuration_error");
});

test("Ollama probe returns version and installed model names without exposing arbitrary URLs", async () => {
  const fetcher = (async (input: RequestInfo | URL) => String(input).endsWith("/api/version")
    ? json({ version: "0.40.26" })
    : json({ models: [{ name: "qwen3.5:9b-q4_K_M" }, { name: "other-model" }] })) as FetchLike;
  const result = await probeOllamaRuntime(undefined, fetcher);
  assert.deepEqual(result, { available: true, version: "0.40.26", models: ["qwen3.5:9b-q4_K_M", "other-model"] });
});

test("Ollama HTTP failures retain only a bounded diagnostic category", async () => {
  let failure: { kind: string; code?: string } | undefined;
  const adapter = new OllamaAdapter({ modelId: baseRequest.model }, (async () =>
    json({ error: "requested context length exceeds the available context window; private-prompt-fragment" }, 400)) as FetchLike);
  await assert.rejects(adapter.generate({
    ...baseRequest,
    audit: { onDispatch() {}, onHttpResponse() {}, onComplete() {}, onFailure(kind, code) { failure = { kind, code }; } }
  }), (error: unknown) => error instanceof ModelProviderError &&
    error.kind === "request_rejected" &&
    error.diagnosticCode === "OLLAMA_HTTP_400_CONTEXT_LENGTH" &&
    !error.message.includes("private-prompt-fragment"));
  assert.deepEqual(failure, { kind: "request_rejected", code: "OLLAMA_HTTP_400_CONTEXT_LENGTH" });
});

test("Ollama HTTP error bodies that exceed the diagnostic cap are not retained", async () => {
  const oversized = "x".repeat(5 * 1024);
  const adapter = new OllamaAdapter({ modelId: baseRequest.model }, (async () =>
    new Response(oversized, { status: 400 })) as FetchLike);
  await assert.rejects(adapter.generate(baseRequest), (error: unknown) =>
    error instanceof ModelProviderError && error.diagnosticCode === "OLLAMA_ERROR_BODY_UNREADABLE");
});


test("Ollama adapter maps Core reasoning mode to the OpenAI-compatible reasoning effort field", async () => {
  let body: Record<string, unknown> | undefined;
  const adapter = new OllamaAdapter({ modelId: baseRequest.model }, (async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return json({ choices: [{ message: { content: "完成" }, finish_reason: "stop" }] });
  }) as FetchLike);
  await adapter.generate({ ...baseRequest, reasoning: "enabled" });
  assert.equal(body?.reasoning_effort, "medium");
});
