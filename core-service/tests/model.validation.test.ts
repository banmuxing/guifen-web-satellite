import assert from "node:assert/strict";
import test from "node:test";
import { ModelRequestValidationError, validateModelRequest } from "../src/model/model.validation.js";

const validRequest = {
  requestId: "req-001",
  model: "deepseek-flash",
  messages: [
    { role: "system", content: "You are Guifen." },
    { role: "user", content: "Hello." }
  ],
  maxOutputTokens: 1024,
  reasoning: "disabled",
  stream: false,
  timeoutMs: 30_000
} as const;

test("accepts a valid provider-neutral text request", () => {
  const request = validateModelRequest(validRequest);
  assert.equal(request.requestId, "req-001");
  assert.equal(request.messages.length, 2);
  assert.equal(request.reasoning, "disabled");
});

test("preserves message order and content", () => {
  const request = validateModelRequest(validRequest);
  assert.deepEqual(request.messages, validRequest.messages);
});

test("rejects an empty message list", () => {
  assert.throws(
    () => validateModelRequest({ ...validRequest, messages: [] }),
    ModelRequestValidationError
  );
});

test("rejects unsupported message roles", () => {
  assert.throws(
    () => validateModelRequest({
      ...validRequest,
      messages: [{ role: "developer", content: "result" }]
    }),
    /messages\[0\]\.role is invalid/
  );
});

test("rejects empty message content", () => {
  assert.throws(
    () => validateModelRequest({
      ...validRequest,
      messages: [{ role: "user", content: "   " }]
    }),
    /content must be non-empty text/
  );
});

test("requires an explicit reasoning mode", () => {
  const withoutReasoning = { ...validRequest, reasoning: undefined };
  assert.throws(
    () => validateModelRequest(withoutReasoning),
    /reasoning must be disabled or enabled/
  );
});

test("bounds output tokens and timeout", () => {
  assert.throws(
    () => validateModelRequest({ ...validRequest, maxOutputTokens: 0 }),
    /maxOutputTokens must be a positive safe integer/
  );
  assert.throws(
    () => validateModelRequest({ ...validRequest, timeoutMs: 600_001 }),
    /timeoutMs must be an integer/
  );
});

test("rejects invalid temperature", () => {
  assert.throws(
    () => validateModelRequest({ ...validRequest, temperature: 2.1 }),
    /temperature must be a finite number/
  );
});

test("rejects oversized identifiers and message collections", () => {
  assert.throws(
    () => validateModelRequest({ ...validRequest, requestId: "x".repeat(129) }),
    /requestId must be/
  );
  assert.throws(
    () => validateModelRequest({ ...validRequest, messages: Array(1001).fill(validRequest.messages[0]) }),
    /messages must contain/
  );
});

test("validates provider-neutral function tool definitions", () => {
  const tool = {
    type: "function" as const,
    function: {
      name: "web_search",
      description: "Search public information",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  };
  const result = validateModelRequest({
    requestId: "tool-validation-1",
    model: "deepseek-flash",
    messages: [{ role: "user", content: "Search" }],
    maxOutputTokens: 128,
    reasoning: "disabled",
    stream: false,
    timeoutMs: 1_000,
    tools: [tool]
  });
  assert.deepEqual(result.tools, [tool]);
  assert.throws(() => validateModelRequest({
    requestId: "tool-validation-2",
    model: "deepseek-flash",
    messages: [{ role: "user", content: "Search" }],
    maxOutputTokens: 128,
    reasoning: "disabled",
    stream: false,
    timeoutMs: 1_000,
    tools: [{ ...tool, function: { ...tool.function, name: "Invalid Name" } }]
  }));
});


test("validates assistant tool-call and tool-result messages", () => {
  const base = {
    requestId: "tool-message-1",
    model: "deepseek-flash",
    maxOutputTokens: 128,
    reasoning: "disabled" as const,
    stream: false,
    timeoutMs: 1_000
  };
  const result = validateModelRequest({
    ...base,
    messages: [
      { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "weather_lookup", arguments: "{\"location\":\"Shanghai\"}" }] },
      { role: "tool", toolCallId: "call_1", content: "{\"ok\":true}" }
    ]
  });
  assert.equal(result.messages[0]?.toolCalls?.[0]?.name, "weather_lookup");
  assert.equal(result.messages[1]?.toolCallId, "call_1");
  assert.throws(() => validateModelRequest({
    ...base,
    messages: [{ role: "tool", content: "result" }]
  }));
});

test("rejects unmatched or incomplete tool call message sequences", () => {
  const base = {
    requestId: "tool-message-sequence-1",
    model: "deepseek-flash",
    maxOutputTokens: 128,
    reasoning: "disabled" as const,
    stream: false,
    timeoutMs: 1_000
  };
  const call = {
    role: "assistant",
    content: "",
    toolCalls: [{ id: "call_expected", name: "weather_lookup", arguments: "{}" }]
  };
  assert.throws(() => validateModelRequest({
    ...base,
    messages: [call]
  }), /missing tool results/);
  assert.throws(() => validateModelRequest({
    ...base,
    messages: [
      call,
      { role: "tool", toolCallId: "call_other", content: "{\"ok\":true}" }
    ]
  }), /does not match/);
});


test("requires native web search to be an explicit boolean", () => {
  assert.throws(() => validateModelRequest({
    ...validRequest,
    webSearch: "yes"
  }), /webSearch must be boolean/);
});
