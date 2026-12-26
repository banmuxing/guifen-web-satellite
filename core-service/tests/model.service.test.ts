import assert from "node:assert/strict";
import test from "node:test";
import { ModelService } from "../src/model/model.service.js";
import { resolveModelRoute } from "../src/model/model-routing.js";
import { ModelProviderError } from "../src/model/model.error.js";
import type { ModelProvider } from "../src/model/model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent } from "../src/model/model.types.js";

const config = {
  deepseekModelId: "deepseek-flash",
  defaultTimeoutMs: 12_000,
  reasoningTimeoutMs: 60_000,
  researchTimeoutMs: 90_000,
  defaultMaxOutputTokens: 512,
  defaultReasoning: "disabled" as const,
  defaultTemperature: 0.3,
  ollamaContextWindowTokens: 4_096,
  ollamaContextSafetyMarginTokens: 384,
  ollamaMaxInputTokens: 12_288
};

function fakeProvider(onGenerate: (request: ModelRequest) => Promise<ModelResponse>, onStream: (request: ModelRequest) => AsyncIterable<ModelStreamEvent>, supportsNativeWebSearch = false, providerId?: string): ModelProvider {
  return {
    providerId: providerId ?? (supportsNativeWebSearch ? "deepseek" : "fake"),
    ...(supportsNativeWebSearch ? { supportsNativeWebSearch: true } : {}),
    generate: onGenerate,
    stream: onStream
  };
}

const response: ModelResponse = {
  requestId: "req-service-1",
  provider: "fake",
  model: "fake-model",
  providerResponseId: null,
  text: "你好",
  finishReason: "stop",
  usage: {
    inputTokens: 4,
    outputTokens: 2,
    totalTokens: 6,
    cacheHitInputTokens: null,
    cacheMissInputTokens: null,
    reasoningTokens: null
  },
  durationMs: 10
};

test("applies server-owned defaults and delegates a non-streaming request", async () => {
  let captured: ModelRequest | undefined;
  const service = new ModelService(fakeProvider(async request => {
    captured = request;
    return response;
  }, async function* () {}), config);

  const result = await service.generate({
    requestId: "req-service-1",
    messages: [{ role: "user", content: "你好" }]
  });

  assert.equal(result.text, "你好");
  assert.equal(captured?.model, "deepseek-flash");
  assert.equal(captured?.maxOutputTokens, 512);
  assert.equal(captured?.timeoutMs, 12_000);
  assert.equal(captured?.reasoning, "disabled");
  assert.equal(captured?.temperature, 0.3);
  assert.equal(captured?.stream, false);
});

test("does not allow callers to supply or increase the server token budget", async () => {
  let captured: ModelRequest | undefined;
  const service = new ModelService(fakeProvider(async request => {
    captured = request;
    return response;
  }, async function* () {}), config);

  await service.generate({
    requestId: "req-service-2",
    messages: [{ role: "user", content: "继续" }],
    maxOutputTokens: 999_999
  } as never);

  assert.equal(captured?.maxOutputTokens, 512);
});

test("uses a larger server-owned output budget for research without changing ordinary chat", async () => {
  const captured: ModelRequest[] = [];
  const service = new ModelService(fakeProvider(async request => {
    captured.push(request);
    return response;
  }, async function* () {}), config);

  await service.generate({
    requestId: "req-normal-budget",
    messages: [{ role: "user", content: "普通聊天" }]
  });
  await service.generateResearch({
    requestId: "req-research-budget",
    messages: [{ role: "user", content: "多来源研究" }],
    maxOutputTokens: 999_999
  } as never);

  assert.equal(captured[0]?.maxOutputTokens, 512);
  assert.equal(captured[0]?.timeoutMs, 12_000);
  assert.equal(captured[1]?.maxOutputTokens, 8_192);
  assert.equal(captured[1]?.timeoutMs, 90_000);
});

test("rejects invalid messages without invoking the provider", async () => {
  let called = false;
  const service = new ModelService(fakeProvider(async () => {
    called = true;
    return response;
  }, async function* () {}), config);

  await assert.rejects(
    service.generate({ requestId: "req-invalid", messages: [{ role: "user", content: " " }] }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "request_rejected"
  );
  assert.equal(called, false);
});

test("streams provider events with the same server-owned request policy", async () => {
  let captured: ModelRequest | undefined;
  const service = new ModelService(fakeProvider(async () => response, async function* (request) {
    captured = request;
    yield { type: "text_delta", requestId: request.requestId, text: "你" };
    yield {
      type: "completed",
      requestId: request.requestId,
      provider: "fake",
      model: "fake-model",
      providerResponseId: null,
      finishReason: "stop",
      usage: response.usage,
      durationMs: 10
    };
  }), config);

  const events: ModelStreamEvent[] = [];
  for await (const event of service.stream({
    requestId: "req-stream",
    messages: [{ role: "user", content: "你好" }]
  })) events.push(event);

  assert.equal(captured?.stream, true);
  assert.equal(captured?.maxOutputTokens, 512);
  assert.deepEqual(events.map(event => event.type), ["text_delta", "completed"]);
});

test("returns a safe failed event for invalid streaming input", async () => {
  let called = false;
  const service = new ModelService(fakeProvider(async () => response, async function* () {
    called = true;
  }), config);

  const events: ModelStreamEvent[] = [];
  for await (const event of service.stream({
    requestId: "req-bad-stream",
    messages: [{ role: "user", content: "" }]
  })) events.push(event);

  assert.equal(called, false);
  assert.equal(events[0]?.type, "failed");
  if (events[0]?.type === "failed") {
    assert.equal(events[0].kind, "request_rejected");
    assert.equal(events[0].message, "Model invocation was invalid");
  }
});


test("enforces preflight policy before a non-streaming provider request", async () => {
  let called = false;
  const service = new ModelService(fakeProvider(async () => {
    called = true;
    return response;
  }, async function* () {}), config);
  service.setPreflightGuard(() => {
    throw new ModelProviderError("request_rejected", "Daily model budget limit reached");
  });
  await assert.rejects(
    service.generate({ requestId: "req-budget-block", messages: [{ role: "user", content: "test" }] }),
    (error: unknown) => error instanceof ModelProviderError && error.kind === "request_rejected"
  );
  assert.equal(called, false);
});

test("returns a failed stream event when preflight policy blocks the request", async () => {
  let called = false;
  const service = new ModelService(fakeProvider(async () => response, async function* () {
    called = true;
  }), config);
  service.setPreflightGuard(() => {
    throw new ModelProviderError("request_rejected", "Daily model budget limit reached");
  });
  const events: ModelStreamEvent[] = [];
  for await (const event of service.stream({
    requestId: "req-budget-stream-block",
    messages: [{ role: "user", content: "test" }]
  })) events.push(event);
  assert.deepEqual(events.map(event => event.type), ["failed"]);
  assert.equal(called, false);
});


test("keeps the provider that was active when a request entered preflight", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let oldProviderCalled = false;
  let newProviderCalled = false;
  const oldProvider = fakeProvider(async () => {
    oldProviderCalled = true;
    return response;
  }, async function* () {});
  const newProvider = fakeProvider(async () => {
    newProviderCalled = true;
    return { ...response, provider: "new" };
  }, async function* () {});
  const service = new ModelService(oldProvider, config);
  service.setPreflightGuard(async () => { await gate; });
  const pending = service.generate({
    requestId: "req-provider-switch",
    messages: [{ role: "user", content: "正在执行的请求" }]
  });
  service.setProvider(newProvider);
  release();
  const result = await pending;
  assert.equal(oldProviderCalled, true);
  assert.equal(newProviderCalled, false);
  assert.equal(result.provider, "fake");
});

test("keeps the provider that was active when a streaming request entered preflight", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let oldProviderCalled = false;
  let newProviderCalled = false;
  const oldProvider = fakeProvider(async () => response, async function* (request) {
    oldProviderCalled = true;
    yield { type: "text_delta", requestId: request.requestId, text: "old" };
  });
  const newProvider = fakeProvider(async () => response, async function* () {
    newProviderCalled = true;
  });
  const service = new ModelService(oldProvider, config);
  service.setPreflightGuard(async () => { await gate; });
  const pending = (async () => {
    const events: ModelStreamEvent[] = [];
    for await (const event of service.stream({
      requestId: "req-provider-stream-switch",
      messages: [{ role: "user", content: "正在执行的流式请求" }]
    })) events.push(event);
    return events;
  })();
  service.setProvider(newProvider);
  release();
  const events = await pending;
  assert.equal(oldProviderCalled, true);
  assert.equal(newProviderCalled, false);
  assert.equal(events[0]?.type, "text_delta");
});


test("exposes native web search only for providers and models that support it", async () => {
  let captured: ModelRequest | undefined;
  const provider = fakeProvider(
    async request => { captured = request; return response; },
    async function* () {},
    true
  );
  const service = new ModelService(provider, config);
  assert.equal(service.supportsNativeWebSearch, true);
  await service.generate({
    requestId: "req-native-search",
    messages: [{ role: "user", content: "Search the web" }],
    webSearch: true
  });
  assert.equal(captured?.webSearch, true);
  service.setSelectedModelId("deepseek-v4-pro");
  assert.equal(service.supportsNativeWebSearch, false);
});

test("attaches request audit hooks and records a parsed provider response", async () => {
  let captured: ModelRequest | undefined;
  let completed = false;
  let selectedProvider = "";
  const service = new ModelService(fakeProvider(async request => {
    captured = request;
    return response;
  }, async function* () {}), config);
  service.setRequestAuditFactory((request, providerId) => {
    selectedProvider = providerId;
    return {
      onDispatch: () => undefined,
      onHttpResponse: () => undefined,
      onComplete: () => { completed = true; },
      onFailure: () => undefined
    };
  });
  await service.generate({
    requestId: "req-audit-hooks",
    messages: [{ role: "user", content: "审计测试" }]
  });
  assert.equal(selectedProvider, "fake");
  assert.ok(captured?.audit);
  assert.equal(completed, true);
});

test("uses request-scoped routing model without mutating the active model", async () => {
  const captured: ModelRequest[] = [];
  const service = new ModelService(fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId, model: request.model };
  }, async function* () {}), config);
  service.setRoutingResolver(input => ({
    policyVersion: "p5.1",
    mode: "automatic",
    taskType: input.requestId === "route-high" ? "complex_reasoning" : "conversation",
    complexity: input.requestId === "route-high" ? "high" : "low",
    providerId: input.providerId,
    requestedModelId: input.selectedModelId,
    selectedModelId: input.requestId === "route-high" ? "deepseek-v4-pro" : "deepseek-flash",
    reason: "test"
  }));
  await Promise.all([
    service.generate({ requestId: "route-high", messages: [{ role: "user", content: "分析复杂问题" }] }),
    service.generate({ requestId: "route-low", messages: [{ role: "user", content: "你好" }] })
  ]);
  assert.deepEqual(captured.map(request => request.model).sort(), ["deepseek-flash", "deepseek-v4-pro"]);
  assert.equal(service.selectedModelId, "deepseek-flash");
  assert.ok(captured.every(request => request.routing?.policyVersion === "p5.1"));
});


test("uses task-aware Ollama output budgets while preserving cloud research budgets", async () => {
  const captured: ModelRequest[] = [];
  const ollama = new ModelService(fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId, provider: "ollama" };
  }, async function* (request) {
    captured.push(request);
    yield { type: "completed", requestId: request.requestId, provider: "ollama",
      model: request.model, providerResponseId: null, finishReason: "stop",
      usage: response.usage, durationMs: 1 };
  }, false, "ollama"), { ...config, ollamaContextWindowTokens: 16_384 });

  await ollama.generate({ requestId: "ollama-chat-budget", messages: [{ role: "user", content: "你好" }] });
  await ollama.generatePlanning({ requestId: "ollama-planning-budget", messages: [{ role: "user", content: "规划" }] });
  await ollama.generateResearch({ requestId: "ollama-research-budget", messages: [{ role: "user", content: "研究" }] });
  for await (const _event of ollama.stream({ requestId: "ollama-stream-budget", messages: [{ role: "user", content: "流式" }] })) { /* consume */ }

  assert.deepEqual(captured.map(request => request.maxOutputTokens), [512, 2_048, 4_096, 512]);

  const compactContext = new ModelService(fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId, provider: "ollama" };
  }, async function* () {}, false, "ollama"), config);
  await compactContext.generateResearch({
    requestId: "ollama-research-compact-context",
    messages: [{ role: "user", content: "小上下文研究" }]
  });
  assert.equal(captured.at(-1)?.maxOutputTokens, 2_688);

  const cloudCaptured: ModelRequest[] = [];
  const cloud = new ModelService(fakeProvider(async request => {
    cloudCaptured.push(request);
    return response;
  }, async function* () {}, true), config);
  await cloud.generateResearch({ requestId: "cloud-research-budget", messages: [{ role: "user", content: "研究" }] });
  assert.equal(cloudCaptured[0]?.maxOutputTokens, 8_192);
});


test("raises Ollama output budget for classified complex reasoning without changing ordinary chat", async () => {
  const captured: ModelRequest[] = [];
  const service = new ModelService(fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId, provider: "ollama" };
  }, async function* () {}, false, "ollama"), {
    ...config,
    defaultMaxOutputTokens: 1_024,
    ollamaContextWindowTokens: 16_384
  });
  // Match production wiring: classification remains active even when automatic
  // model switching is disabled.
  service.setRoutingResolver(input => resolveModelRoute({ ...input, enabled: false }));

  await service.generate({
    requestId: "ollama-default-chat-budget",
    messages: [{ role: "user", content: "你好" }]
  });
  await service.generate({
    requestId: "ollama-complex-reasoning-budget",
    messages: [{ role: "user", content: "请回顾刚才六次测试的回答，逐一说明至少三个具体错误，并指出当前对话中哪些事实能够证明这些错误。" }]
  });
  await service.generatePlanning({
    requestId: "ollama-planning-task-budget",
    messages: [{ role: "user", content: "制定分阶段计划" }]
  });
  await service.generateResearch({
    requestId: "ollama-research-task-budget",
    messages: [{ role: "user", content: "研究并核实多个来源" }]
  });

  assert.deepEqual(captured.map(request => request.maxOutputTokens), [1_024, 2_048, 2_048, 4_096]);
});

test("fits Ollama messages before dispatch while preserving system policy and the current user request", async () => {
  let captured: ModelRequest | undefined;
  const service = new ModelService(fakeProvider(async request => {
    captured = request;
    return { ...response, requestId: request.requestId, provider: "ollama" };
  }, async function* () {}, false, "ollama"), config);
  await service.generate({
    requestId: "ollama-context-trim",
    messages: [
      { role: "system", content: "安全规则" },
      { role: "system", content: "身份规则" },
      { role: "user", content: "旧问题 ".repeat(2_000) },
      { role: "assistant", content: "旧回答 ".repeat(2_000) },
      { role: "user", content: "当前必须回答的问题" }
    ]
  });
  assert.equal(captured?.messages[0]?.content, "安全规则");
  assert.equal(captured?.messages[1]?.content, "身份规则");
  assert.equal(captured?.messages.at(-1)?.content, "当前必须回答的问题");
  assert.equal(captured?.messages.some(message => message.content.includes("旧问题")), false);
});

test("rejects Ollama dispatch when mandatory context alone exceeds the safe budget", async () => {
  let called = false;
  const service = new ModelService(fakeProvider(async () => {
    called = true;
    return response;
  }, async function* () {}, false, "ollama"), config);
  await assert.rejects(
    service.generate({
      requestId: "ollama-context-overflow",
      messages: [
        { role: "system", content: "不可裁剪的安全规则 ".repeat(5_000) },
        { role: "user", content: "当前请求" }
      ]
    }),
    (error: unknown) => error instanceof ModelProviderError &&
      error.kind === "request_rejected" && error.diagnosticCode?.startsWith("OLLAMA_CONTEXT_BUDGET_EXCEEDED_ESTIMATED_")
  );
  assert.equal(called, false);
});


test("records an auditable preflight rejection before any Ollama dispatch", async () => {
  let called = false;
  let failureCode: string | undefined;
  let auditedRequest: ModelRequest | undefined;
  const service = new ModelService(fakeProvider(async () => {
    called = true;
    return response;
  }, async function* () {}, false, "ollama"), config);
  service.setRequestAuditFactory(request => {
    auditedRequest = request;
    return {
      onDispatch: () => undefined,
      onHttpResponse: () => undefined,
      onComplete: () => undefined,
      onFailure: (_kind, code) => { failureCode = code; }
    };
  });
  await assert.rejects(service.generate({
    requestId: "ollama-context-preflight-audit",
    messages: [
      { role: "system", content: "不可裁剪的安全规则 ".repeat(5_000), contextPriority: "required" },
      { role: "user", content: "当前请求", contextPriority: "required" }
    ]
  }), (error: unknown) => error instanceof ModelProviderError &&
    error.kind === "request_rejected" && error.diagnosticCode?.startsWith("OLLAMA_CONTEXT_BUDGET_EXCEEDED_ESTIMATED_"));
  assert.equal(called, false);
  assert.equal(auditedRequest?.requestId, "ollama-context-preflight-audit");
  assert.match(failureCode ?? "", /^OLLAMA_CONTEXT_BUDGET_EXCEEDED_ESTIMATED_\d+_MAX_INPUT_\d+$/);
});

test("uses separate bounded input budgets for DeepSeek chat and research", async () => {
  const captured: ModelRequest[] = [];
  const provider = fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId, provider: "deepseek" };
  }, async function* () {}, false, "deepseek");
  const service = new ModelService(provider, config);
  const history = [
    { role: "system" as const, content: "Core safety policy" },
    { role: "user" as const, content: "older context ".repeat(3_500) },
    { role: "assistant" as const, content: "older answer ".repeat(3_500) },
    { role: "user" as const, content: "当前问题" }
  ];
  await service.generate({ requestId: "deepseek-chat-input-cap", messages: history });
  await service.generateResearch({ requestId: "deepseek-research-input-cap", messages: history });
  assert.equal(captured[0]?.messages.some(message => message.content.includes("older context")), false);
  assert.equal(captured[1]?.messages.some(message => message.content.includes("older context")), true);
  assert.equal(captured[0]?.maxOutputTokens, 512);
  assert.equal(captured[1]?.maxOutputTokens, 8_192);
});

test("applies the configured 16K Ollama window and 12K application input ceiling", async () => {
  const captured: ModelRequest[] = [];
  const provider = fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId, provider: "ollama" };
  }, async function* () {}, false, "ollama");
  const service = new ModelService(provider, {
    ...config,
    ollamaContextWindowTokens: 16_384,
    ollamaContextSafetyMarginTokens: 384,
    ollamaMaxInputTokens: 12_288
  });
  const history = [
    { role: "system" as const, content: "Core safety policy" },
    { role: "user" as const, content: "older context ".repeat(800) },
    { role: "assistant" as const, content: "older answer ".repeat(800) },
    { role: "user" as const, content: "当前问题" }
  ];
  await service.generate({ requestId: "ollama-16k-input-cap", messages: history });
  assert.equal(captured[0]?.messages.some(message => message.content.includes("older context")), true);
});

test("uses a provider-specific diagnostic when DeepSeek mandatory evidence exceeds its budget", async () => {
  let called = false;
  const provider = fakeProvider(async () => {
    called = true;
    return response;
  }, async function* () {}, false, "deepseek");
  const service = new ModelService(provider, config);
  await assert.rejects(
    service.generate({
      requestId: "deepseek-context-overflow",
      messages: [
        { role: "system", content: "safety", contextPriority: "required" },
        { role: "user", content: "current", contextPriority: "required" },
        { role: "assistant", content: "", toolCalls: [{ id: "call-1", name: "read_public_page", arguments: "{}" }] },
        { role: "tool", toolCallId: "call-1", content: "source evidence ".repeat(5_000) }
      ]
    }),
    (error: unknown) => error instanceof ModelProviderError &&
      error.kind === "request_rejected" &&
      error.diagnosticCode?.startsWith("DEEPSEEK_CONTEXT_BUDGET_EXCEEDED_ESTIMATED_")
  );
  assert.equal(called, false);
});

test("uses a separate reasoning timeout for complex reasoning and planning in generate and stream", async () => {
  const captured: ModelRequest[] = [];
  const provider = fakeProvider(async request => {
    captured.push(request);
    return { ...response, requestId: request.requestId };
  }, async function* (request) {
    captured.push(request);
    yield { type: "completed", requestId: request.requestId, provider: "fake",
      model: request.model, providerResponseId: null, finishReason: "stop",
      usage: response.usage, durationMs: 1 };
  });
  const service = new ModelService(provider, config);
  service.setRoutingResolver(input => resolveModelRoute({ ...input, enabled: false }));

  await service.generate({ requestId: "timeout-chat", messages: [{ role: "user", content: "你好" }] });
  await service.generate({ requestId: "timeout-reasoning", messages: [{ role: "user", content: "请分析并证明多个事实之间的关系" }] });
  await service.generatePlanning({ requestId: "timeout-planning", messages: [{ role: "user", content: "规划实施步骤" }] });
  await service.generateResearch({ requestId: "timeout-research", messages: [{ role: "user", content: "研究多个来源" }] });
  for await (const _event of service.stream({ requestId: "timeout-stream-chat", messages: [{ role: "user", content: "你好" }] })) { /* consume */ }
  for await (const _event of service.stream({ requestId: "timeout-stream-reasoning", messages: [{ role: "user", content: "分析架构并比较方案" }] })) { /* consume */ }
  for await (const _event of service.stream({ requestId: "timeout-stream-planning", messages: [{ role: "user", content: "规划任务步骤" }] })) { /* consume */ }
  for await (const _event of service.stream({ requestId: "timeout-stream-research", messages: [{ role: "user", content: "研究多个来源" }] })) { /* consume */ }

  assert.deepEqual(captured.map(request => request.timeoutMs), [
    12_000, 60_000, 60_000, 90_000,
    12_000, 60_000, 60_000, 90_000
  ]);
});
