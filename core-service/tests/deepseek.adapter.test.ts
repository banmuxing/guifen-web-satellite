import assert from "node:assert/strict";
import test from "node:test";
import { DeepSeekAdapter, type FetchLike } from "../src/model/deepseek.adapter.js";
import { ModelProviderError } from "../src/model/model.error.js";
import type { ModelRequest } from "../src/model/model.types.js";

const request: ModelRequest = {
  requestId: "req-deepseek-1",
  model: "deepseek-flash",
  messages: [
    { role: "system", content: "You are Guifen." },
    { role: "user", content: "你好" }
  ],
  maxOutputTokens: 256,
  reasoning: "disabled",
  stream: false,
  timeoutMs: 1_000
};

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function adapter(fetchImpl: FetchLike, overrides: Record<string, unknown> = {}): DeepSeekAdapter {
  return new DeepSeekAdapter({
    apiKey: "test-secret",
    modelId: "deepseek-flash",
    ...overrides
  }, fetchImpl);
}

test("sends a server-configured model, explicit thinking mode and bounded output", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const client = adapter(async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return response({
      id: "chatcmpl-test",
      model: "deepseek-flash",
      choices: [{ message: { content: "你好，我在。" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 8,
        total_tokens: 20,
        prompt_cache_hit_tokens: 4,
        prompt_cache_miss_tokens: 8,
        completion_tokens_details: { reasoning_tokens: 0 }
      }
    });
  });

  const result = await client.generate(request);
  assert.equal(capturedUrl, "https://api.deepseek.com/chat/completions");
  assert.equal((capturedInit?.headers as Record<string, string>).authorization, "Bearer test-secret");
  const body = JSON.parse(String(capturedInit?.body));
  assert.equal(body.model, "deepseek-flash");
  assert.equal(body.max_tokens, 256);
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.deepEqual(body.messages, request.messages);
  assert.equal(body.stream, false);
  assert.equal(result.text, "你好，我在。");
  assert.equal(result.usage.inputTokens, 12);
  assert.equal(result.usage.cacheHitInputTokens, 4);
  assert.equal(result.usage.cacheMissInputTokens, 8);
  assert.equal(result.usage.reasoningTokens, 0);
});

test("uses the allowlisted model selected by the Core runtime", async () => {
  let capturedModel = "";
  const client = adapter(async (_input, init) => {
    capturedModel = JSON.parse(String(init?.body)).model;
    return response({
      model: "deepseek-v4-pro",
      choices: [{ message: { content: "已切换模型" }, finish_reason: "stop" }]
    });
  });
  await client.generate({ ...request, model: "deepseek-v4-pro" });
  assert.equal(capturedModel, "deepseek-v4-pro");
});

test("does not require a key at construction but refuses a model call clearly", async () => {
  const client = new DeepSeekAdapter({ modelId: "deepseek-flash" }, async () => response({}));
  await assert.rejects(client.generate(request), (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "configuration_error"
  );
});

test("maps missing usage fields to null rather than zero", async () => {
  const client = adapter(async () => response({
    choices: [{ message: { content: "ok" }, finish_reason: "stop" }]
  }));
  const result = await client.generate(request);
  assert.deepEqual(result.usage, {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    cacheHitInputTokens: null,
    cacheMissInputTokens: null,
    reasoningTokens: null
  });
});

test("maps authentication, rate limit, provider and request errors", async (t) => {
  for (const [status, kind] of [
    [401, "authentication_error"],
    [429, "rate_limited"],
    [503, "provider_unavailable"],
    [400, "request_rejected"]
  ] as const) {
    await t.test(String(status), async () => {
      const client = adapter(async () => new Response("private provider detail", { status }));
      await assert.rejects(client.generate(request), (error: unknown) =>
        error instanceof ModelProviderError && error.kind === kind && !error.message.includes("private")
      );
    });
  }
});

test("rejects malformed provider JSON and malformed completion shape", async (t) => {
  await t.test("invalid JSON", async () => {
    const client = adapter(async () => new Response("{not-json"));
    await assert.rejects(client.generate(request), (error: unknown) =>
      error instanceof ModelProviderError && error.kind === "response_invalid"
    );
  });
  await t.test("missing assistant content", async () => {
    const client = adapter(async () => response({ choices: [{ message: { role: "assistant" } }] }));
    await assert.rejects(client.generate(request), (error: unknown) =>
      error instanceof ModelProviderError && error.kind === "response_invalid"
    );
  });
});

test("rejects responses larger than the configured bound", async () => {
  const client = adapter(async () => new Response(JSON.stringify({
    choices: [{ message: { content: "x".repeat(4096) } }]
  })), { maxResponseBytes: 1024 });
  await assert.rejects(client.generate(request), (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "response_invalid"
  );
});

test("maps network failures without leaking transport details", async () => {
  const client = adapter(async () => {
    throw new Error("socket failed with private details");
  });
  await assert.rejects(client.generate(request), (error: unknown) =>
    error instanceof ModelProviderError &&
    error.kind === "provider_unavailable" &&
    !error.message.includes("private")
  );
});

test("honors caller cancellation", async () => {
  const controller = new AbortController();
  const client = adapter((_input, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  const pending = client.generate({ ...request, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "cancelled"
  );
});

test("honors request timeout", async () => {
  const client = adapter((_input, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  await assert.rejects(client.generate({ ...request, timeoutMs: 10 }), (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "timeout"
  );
});

test("rejects untrusted base URL configuration", () => {
  assert.throws(
    () => new DeepSeekAdapter({ modelId: "deepseek-flash", baseUrl: "http://127.0.0.1:8080" }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "configuration_error"
  );
});

test("rejects streaming requests on the non-streaming method", async () => {
  const client = adapter(async () => response({}));
  await assert.rejects(client.generate({ ...request, stream: true }), (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "request_rejected"
  );
});

test("sends function tools and normalizes DeepSeek tool-call responses", async () => {
  let body: Record<string, unknown> | undefined;
  const client = adapter(async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return response({
      id: "chatcmpl-tool",
      model: "deepseek-flash",
      choices: [{
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "call_weather_1",
            type: "function",
            function: { name: "web_search", arguments: "{\"query\":\"weather today\"}" }
          }]
        },
        finish_reason: "tool_calls"
      }]
    });
  });
  const tools = [{
    type: "function" as const,
    function: {
      name: "web_search",
      description: "Search public information",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  }];
  const result = await client.generate({ ...request, tools });
  assert.deepEqual(body?.tools, tools);
  assert.equal(body?.tool_choice, "auto");
  assert.equal(result.text, "");
  assert.deepEqual(result.toolCalls, [{
    id: "call_weather_1",
    name: "web_search",
    arguments: "{\"query\":\"weather today\"}"
  }]);
});


test("parses a stale DSML tool call only when Core explicitly marks the tool budget exhausted", async () => {
  const dsml = '<｜DSML｜ calls><｜DSML｜ invoke name="read_public_page"><｜DSML｜ parameter name="url" string="true">https://example.com</｜DSML｜ parameter></｜DSML｜ invoke></｜DSML｜ calls>';
  const client = adapter(async () => response({
    choices: [{ message: { content: dsml }, finish_reason: "stop" }]
  }));

  await assert.rejects(client.generate(request), (error: unknown) =>
    error instanceof ModelProviderError && error.diagnosticCode === "MODEL_DSML_TOOL_NOT_EXPOSED"
  );

  const result = await client.generate({ ...request, allowUnexposedToolCalls: true });
  assert.deepEqual(result.toolCalls, [{
    id: "dsml_req-deepseek-1_0",
    name: "read_public_page",
    arguments: "{\\"url\\":\\"https://example.com\\"}"
  }]);
});

test("enables DeepSeek native web search and normalizes safe source citations", async () => {
  let body: Record<string, unknown> | undefined;
  const client = adapter(async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return response({
      id: "chatcmpl-web",
      model: "deepseek-flash",
      choices: [{
        message: {
          content: "最新信息已核实。",
          annotations: [
            { type: "url_citation", url_citation: { url: "https://example.com/report", title: "Example report" } },
            { type: "url_citation", url_citation: { url: "http://insecure.example/report", title: "Insecure" } },
            { type: "url_citation", url_citation: { url: "https://user:pass@example.com/private", title: "Credentials" } }
          ],
          server_tool_calls: [{ index: 0, calls: [{ type: "deepseek_web_search", kind: "search" }] }]
        },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
    });
  });
  const result = await client.generate({ ...request, webSearch: true });
  assert.deepEqual(body?.tools, [
    { type: "deepseek_web_search" },
    { type: "deepseek_read_url" }
  ]);
  assert.deepEqual(body?.safety_check, { level: "high" });
  assert.equal(result.text, "最新信息已核实。");
  assert.deepEqual(result.citations, [{ url: "https://example.com/report", title: "Example report" }]);
  assert.equal(client.supportsNativeWebSearch, true);
});

test("rejects combining DeepSeek native web tools with client function tools", async () => {
  const client = adapter(async () => response({}));
  await assert.rejects(
    () => client.generate({
      ...request,
      webSearch: true,
      tools: [{
        type: "function",
        function: { name: "weather_lookup", description: "Weather", parameters: { type: "object" } }
      }]
    }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "request_rejected"
  );
});


test("captures provider-returned search sources and page metadata without retaining encrypted page bodies", async () => {
  const answer = "官方公告日期为 2026 年 12 月 11 日。";
  const characters = Array.from(answer);
  const start = characters.join("").indexOf("2026 年 12 月 11 日");
  const client = adapter(async () => response({
    id: "chatcmpl-research",
    model: "deepseek-flash",
    choices: [{
      message: {
        content: answer,
        annotations: [{
          type: "url_citation",
          url_citation: {
            url: "https://openai.com/news/product-releases/",
            title: "OpenAI Product Releases",
            start_index: start,
            end_index: start + Array.from("2026 年 12 月 11 日").length
          }
        }],
        server_tool_calls: [{
          index: 0,
          calls: [
            {
              id: "search-1",
              type: "deepseek_web_search",
              kind: "search",
              status: "completed",
              sources: [{
                type: "url",
                url: "https://openai.com/news/product-releases/",
                title: "Product releases",
                snippet: "Dec 11, 2026 Introducing GPT-6.3 Astra",
                site_name: "OpenAI",
                published_at: "2026-12-11T00:00:00Z"
              }, {
                type: "url",
                url: "http://insecure.example/article",
                title: "Must be ignored",
                snippet: "unsafe"
              }]
            },
            {
              id: "read-1",
              type: "deepseek_read_url",
              kind: "read_link",
              status: "completed",
              page: {
                url: "https://openai.com/index/introducing-gpt-6-3-astra/",
                title: "Introducing GPT-6.3 Astra",
                published_at: "2026-12-11"
              },
              signature: "must-not-be-retained"
            }
          ]
        }]
      },
      finish_reason: "stop"
    }]
  }));
  const result = await client.generate({ ...request, webSearch: true });
  assert.deepEqual(result.citations, [{
    url: "https://openai.com/news/product-releases/",
    title: "OpenAI Product Releases",
    startIndex: start,
    endIndex: start + Array.from("2026 年 12 月 11 日").length
  }]);
  assert.deepEqual(result.providerToolCalls, [
    { type: "deepseek_web_search", kind: "search", status: "completed", sourceCount: 2 },
    { type: "deepseek_read_url", kind: "read_link", status: "completed", sourceCount: 0 }
  ]);
  assert.deepEqual(result.researchSources, [{
    url: "https://openai.com/news/product-releases/",
    title: "Product releases",
    sourceType: "search",
    snippet: "Dec 11, 2026 Introducing GPT-6.3 Astra",
    siteName: "OpenAI",
    publishedAt: "2026-12-11T00:00:00Z"
  }, {
    url: "https://openai.com/index/introducing-gpt-6-3-astra/",
    title: "Introducing GPT-6.3 Astra",
    sourceType: "page",
    snippet: null,
    siteName: null,
    publishedAt: "2026-12-11"
  }]);
  assert.equal(JSON.stringify(result.researchSources).includes("must-not-be-retained"), false);
});


test("parses DeepSeek DSML tool calls from assistant message content", async () => {
  const dsml = [
    "<｜DSML｜ calls>",
    '<｜DSML｜ invoke name="read_public_page">',
    '<｜DSML｜ parameter name="url" string="true">https://github.com/searxng/searxng/releases</｜DSML｜ parameter>',
    "</｜DSML｜ invoke>",
    "</｜DSML｜ calls>"
  ].join("\n");
  const client = adapter(async () => response({
    id: "chatcmpl-dsml",
    model: "deepseek-flash",
    choices: [{ message: { role: "assistant", content: dsml }, finish_reason: "stop" }]
  }));
  const tools = [{
    type: "function" as const,
    function: {
      name: "read_public_page",
      description: "Read a public page",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] }
    }
  }];
  const result = await client.generate({ ...request, tools });
  assert.equal(result.text, "");
  assert.deepEqual(result.toolCalls, [{
    id: "dsml_req-deepseek-1_0",
    name: "read_public_page",
    arguments: "{\"url\":\"https://github.com/searxng/searxng/releases\"}"
  }]);
});

test("parses DSML after a natural-language lead-in without exposing protocol text", async () => {
  const dsml = [
    "我先把这轮的检索直接做完，再给结论。",
    "<｜｜DSML｜｜ calls>",
    '<｜｜DSML｜｜ invoke name="web_search">',
    '<｜｜DSML｜｜ parameter name="query" string="true">SearXNG official GitHub Releases</｜｜DSML｜｜ parameter>',
    "</｜｜DSML｜｜ invoke>",
    "</｜｜DSML｜｜ calls>"
  ].join("\n");
  const client = adapter(async () => response({
    choices: [{ message: { role: "assistant", content: dsml }, finish_reason: "stop" }]
  }));
  const tools = [{
    type: "function" as const,
    function: {
      name: "web_search",
      description: "Search public information",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  }];
  const result = await client.generate({ ...request, tools });
  assert.equal(result.text, "我先把这轮的检索直接做完，再给结论。");
  assert.equal(result.toolCalls?.[0]?.name, "web_search");
  assert.deepEqual(JSON.parse(result.toolCalls?.[0]?.arguments ?? "{}"), {
    query: "SearXNG official GitHub Releases"
  });
  assert.doesNotMatch(result.text, /DSML/);
});

test("preserves a safe parser diagnostic without exposing provider payloads", async () => {
  const dsml = '<｜DSML｜ calls><｜DSML｜ invoke name="shell_exec"></｜DSML｜ invoke></｜DSML｜ calls>';
  const client = adapter(async () => response({ choices: [{ message: { content: dsml }, finish_reason: "stop" }] }));
  await assert.rejects(client.generate({ ...request, tools: [] }), (error: unknown) =>
    error instanceof ModelProviderError && error.kind === "response_invalid" &&
    error.message === "Model provider returned invalid tool calls" &&
    error.diagnosticCode === "MODEL_DSML_TOOL_NOT_EXPOSED"
  );
});
test("rejects DSML calls to tools not exposed in the current request", async () => {
  const dsml = '<｜DSML｜ calls><｜DSML｜ invoke name="shell_exec"></｜DSML｜ invoke></｜DSML｜ calls>';
  const client = adapter(async () => response({
    choices: [{ message: { content: dsml }, finish_reason: "stop" }]
  }));
  await assert.rejects(
    client.generate({ ...request, tools: [] }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "response_invalid"
  );
});


test("rejects a tool_calls finish reason when DeepSeek returned no parseable tool call", async () => {
  const client = adapter(async () => response({
    choices: [{
      message: { role: "assistant", content: "我现在去查询。" },
      finish_reason: "tool_calls"
    }]
  }));
  const tools = [{
    type: "function" as const,
    function: {
      name: "web_search",
      description: "Search public information",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  }];
  await assert.rejects(client.generate({ ...request, tools }), (error: unknown) =>
    error instanceof ModelProviderError &&
    error.kind === "response_invalid" &&
    error.diagnosticCode === "MODEL_TOOL_CALLS_MISSING"
  );
});


test("reports the exact serialized provider body and HTTP response to request audit hooks", async () => {
  let capturedBody = "";
  let dispatchedBody = "";
  let httpStatus: number | null = null;
  const client = adapter(async (_input, init) => {
    capturedBody = String(init?.body);
    return response({
      id: "audit-response",
      model: "deepseek-flash",
      choices: [{ message: { content: "audit ok" }, finish_reason: "stop" }]
    });
  });
  await client.generate({
    ...request,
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


test("rejects tool calls when the provider marks the response as length-truncated", async () => {
  const client = adapter(async () => response({
    choices: [{
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{
          id: "call-partial",
          type: "function",
          function: { name: "web_search", arguments: JSON.stringify({ query: "partial" }) }
        }]
      },
      finish_reason: "length"
    }]
  }));
  const tools = [{
    type: "function" as const,
    function: {
      name: "web_search",
      description: "Search public information",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  }];
  await assert.rejects(client.generate({ ...request, tools }), (error: unknown) =>
    error instanceof ModelProviderError &&
    error.kind === "response_invalid" &&
    error.diagnosticCode === "MODEL_TOOL_CALLS_TRUNCATED"
  );
});

