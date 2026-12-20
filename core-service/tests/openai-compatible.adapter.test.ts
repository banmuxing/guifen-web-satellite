import assert from "node:assert/strict";
import test from "node:test";
import { OpenAICompatibleAdapter, type FetchLike } from "../src/model/openai-compatible.adapter.js";
import { ModelProviderError } from "../src/model/model.error.js";
import type { ModelRequest } from "../src/model/model.types.js";

const request: ModelRequest = {
  requestId: "req-compatible-1",
  model: "gpt-5.4-mini",
  messages: [{ role: "system", content: "You are Guifen." }, { role: "user", content: "你好" }],
  maxOutputTokens: 256, reasoning: "disabled", stream: false, timeoutMs: 1_000
};

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

test("OpenAI adapter sends allowlisted model and normalizes chat completion usage", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const adapter = new OpenAICompatibleAdapter({
    providerId: "openai", apiKey: "test-openai-secret",
    baseUrl: "https://api.openai.com/v1", modelId: "gpt-5.4-mini"
  }, (async (input, options) => {
    url = String(input); init = options;
    return json({ id: "chatcmpl-test", model: "gpt-5.4-mini", choices: [{ message: { content: "你好" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_tokens_details: { cached_tokens: 3 } } });
  }) as FetchLike);
  const result = await adapter.generate(request);
  assert.equal(url, "https://api.openai.com/v1/chat/completions");
  assert.equal((init?.headers as Record<string, string>).authorization, "Bearer test-openai-secret");
  assert.equal(JSON.parse(String(init?.body)).model, "gpt-5.4-mini");
  assert.equal(JSON.parse(String(init?.body)).max_completion_tokens, 256);
  assert.equal(JSON.parse(String(init?.body)).reasoning_effort, "none");
  assert.equal(result.provider, "openai");
  assert.equal(result.usage.inputTokens, 10);
  assert.equal(result.usage.outputTokens, 5);
  assert.equal(result.usage.cacheHitInputTokens, 3);
  assert.equal(result.usage.cacheMissInputTokens, 7);
});

test("Gemini adapter uses Google's documented OpenAI-compatible endpoint", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const adapter = new OpenAICompatibleAdapter({
    providerId: "gemini", apiKey: "test-gemini-secret",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    modelId: "gemini-3.8-flash"
  }, (async (input, options) => {
    url = String(input); init = options;
    return json({ model: "gemini-3.8-flash", choices: [{ message: { content: "你好，Gemini。" }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 25 } });
  }) as FetchLike);
  const result = await adapter.generate({ ...request, model: "gemini-3.8-flash" });
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal(JSON.parse(String(init?.body)).reasoning_effort, "none");
  assert.equal(result.provider, "gemini");
  assert.equal(result.text, "你好，Gemini。");
  assert.equal(result.usage.inputTokens, 12);
  assert.equal(result.usage.outputTokens, 8);
  assert.equal(result.usage.totalTokens, 25);
  assert.equal(result.usage.reasoningTokens, 5);
});

test("compatible providers reject calls without a credential", async () => {
  const adapter = new OpenAICompatibleAdapter({
    providerId: "openai", modelId: "gpt-5.4-mini", baseUrl: "https://api.openai.com/v1"
  }, (async () => json({})) as FetchLike);
  await assert.rejects(adapter.generate(request), (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "configuration_error"
  );
});

test("compatible adapter rejects non-HTTPS or credential-bearing provider endpoints", () => {
  assert.throws(() => new OpenAICompatibleAdapter({
    providerId: "openai", modelId: "gpt-5.4-mini", baseUrl: "http://api.openai.com/v1"
  }), (error: unknown) => error instanceof ModelProviderError && error.kind === "configuration_error");
});

test("normalizes OpenAI-compatible function tool calls", async () => {
  let body: Record<string, unknown> | undefined;
  const adapter = new OpenAICompatibleAdapter({
    providerId: "openai", apiKey: "test-openai-secret",
    baseUrl: "https://api.openai.com/v1", modelId: "gpt-5.4-mini"
  }, (async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return json({
      choices: [{
        message: {
          content: null,
          tool_calls: [{
            id: "call_search_1",
            type: "function",
            function: { name: "web_search", arguments: "{\"query\":\"latest news\"}" }
          }]
        },
        finish_reason: "tool_calls"
      }]
    });
  }) as FetchLike);
  const tools = [{
    type: "function" as const,
    function: {
      name: "web_search",
      description: "Search public information",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  }];
  const result = await adapter.generate({ ...request, tools });
  assert.deepEqual(body?.tools, tools);
  assert.equal(body?.tool_choice, "auto");
  assert.equal(result.text, "");
  assert.equal(result.toolCalls?.[0]?.name, "web_search");
});

test("reports the exact serialized provider body and HTTP response to request audit hooks", async () => {
  let capturedBody = "";
  let dispatchedBody = "";
  let httpStatus: number | null = null;
  const client = new OpenAICompatibleAdapter({
    apiKey: "test-secret",
    modelId: "gpt-test",
    providerId: "openai"
  }, async (_input, init) => {
    capturedBody = String(init?.body);
    return new Response(JSON.stringify({
      id: "audit-response",
      model: "gpt-test",
      choices: [{ message: { content: "audit ok" }, finish_reason: "stop" }]
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  await client.generate({
    requestId: "audit-openai",
    model: "gpt-test",
    messages: [{ role: "user", content: "hello" }],
    maxOutputTokens: 128,
    reasoning: "disabled",
    stream: false,
    timeoutMs: 1000,
    audit: {
      onDispatch: body => { dispatchedBody = body; },
      onHttpResponse: status => { httpStatus = status; },
      onComplete: () => undefined,
      onFailure: () => undefined
    }
  });
  assert.equal(dispatchedBody, capturedBody);
  assert.equal(httpStatus, 200);
  assert.equal(dispatchedBody.includes("test-secret"), false);
});
