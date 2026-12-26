import assert from "node:assert/strict";
import test from "node:test";
import { fitModelContext, fitOllamaContext } from "../src/model/ollama-context-budget.js";
import type { ModelMessage } from "../src/model/model.types.js";

const msg = (role: ModelMessage["role"], content: string): ModelMessage => ({ role, content });

test("keeps system policy and latest user message while dropping old dialogue", () => {
  const messages: ModelMessage[] = [msg("system", "safety"), msg("system", "identity"),
    msg("user", "old question ".repeat(800)), msg("assistant", "old answer ".repeat(800)), msg("user", "current request")];
  const result = fitOllamaContext({ messages, maxOutputTokens: 512 });
  assert.equal(result.ok, true);
  assert.equal(result.messages[0]?.content, "safety");
  assert.equal(result.messages[1]?.content, "identity");
  assert.equal(result.messages.at(-1)?.content, "current request");
  assert.ok(result.droppedHistoryMessages >= 2);
  assert.ok(result.estimatedInputTokens <= result.maxInputTokens);
});

test("counts tool schemas in the provider input budget", () => {
  const tools = [{ type: "function" as const, function: { name: "web_search", description: "search",
    parameters: { type: "object", description: "schema ".repeat(2_000) } } }];
  const result = fitOllamaContext({ messages: [msg("system", "safety"), msg("user", "research")], tools, maxOutputTokens: 512 });
  assert.equal(result.ok, false);
});

test("preserves tool call and result messages after the current user request", () => {
  const messages: ModelMessage[] = [msg("system", "safety"), msg("user", "current"),
    { role: "assistant", content: "", toolCalls: [{ id: "call-1", name: "web_search", arguments: "{}" }] },
    { role: "tool", toolCallId: "call-1", content: "evidence" }];
  const result = fitOllamaContext({ messages, maxOutputTokens: 512 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.messages, messages);
});

test("drops optional continuity and memory before rejecting required policy and current request", () => {
  const messages: ModelMessage[] = [
    { role: "system", content: "safety", contextPriority: "required" },
    { role: "system", content: "identity", contextPriority: "required" },
    { role: "system", content: "old continuity ".repeat(1_000), contextPriority: "optional" },
    { role: "system", content: "old memory ".repeat(1_000), contextPriority: "optional" },
    { role: "system", content: "current research policy", contextPriority: "required" },
    { role: "user", content: "current request", contextPriority: "required" }
  ];
  const result = fitOllamaContext({ messages, maxOutputTokens: 512 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.messages.map(message => message.content), [
    "safety", "identity", "current research policy", "current request"
  ]);
  assert.equal(result.droppedHistoryMessages, 2);
  assert.ok(result.estimatedInputTokens <= result.maxInputTokens);
});

test("drops optional system context after the current user while retaining required tool protocol", () => {
  const messages: ModelMessage[] = [
    { role: "system", content: "safety" },
    { role: "system", content: "identity" },
    msg("user", "current request"),
    { role: "system", content: "optional post-user context ".repeat(2_000), contextPriority: "optional" },
    { role: "assistant", content: "", toolCalls: [{ id: "call-1", name: "read_public_page", arguments: "{}" }] },
    { role: "tool", toolCallId: "call-1", content: "small evidence" }
  ];
  const result = fitOllamaContext({ messages, maxOutputTokens: 512 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.messages.map(message => message.role), ["system", "system", "user", "assistant", "tool"]);
  assert.equal(result.messages[2]?.content, "current request");
});

test("fails closed when mandatory context alone exceeds the budget", () => {
  const messages = [msg("system", "policy ".repeat(12_000)), msg("user", "current")];
  const result = fitOllamaContext({ messages, maxOutputTokens: 512 });
  assert.equal(result.ok, false);
  assert.equal(result.messages.at(-1)?.content, "current");
});

test("clamps Ollama input to the configured window, output reserve, and application ceiling", () => {
  const result = fitOllamaContext({
    messages: [msg("system", "policy"), msg("user", "request")],
    maxOutputTokens: 512,
    contextWindowTokens: 16_384,
    safetyMarginTokens: 384,
    maxInputTokens: 12_288
  });
  assert.equal(result.maxInputTokens, 12_288);
  const smallerWindow = fitOllamaContext({
    messages: [msg("system", "policy"), msg("user", "request")],
    maxOutputTokens: 512,
    contextWindowTokens: 8_192,
    safetyMarginTokens: 384,
    maxInputTokens: 12_288
  });
  assert.equal(smallerWindow.maxInputTokens, 7_296);
});

test("provider-neutral fitter enforces the DeepSeek task input ceiling without dropping mandatory evidence", () => {
  const messages: ModelMessage[] = [
    { role: "system", content: "safety", contextPriority: "required" },
    { role: "user", content: "current", contextPriority: "required" },
    { role: "assistant", content: "", toolCalls: [{ id: "call-1", name: "read_public_page", arguments: "{}" }] },
    { role: "tool", toolCallId: "call-1", content: "source evidence ".repeat(5_000) }
  ];
  const result = fitModelContext({ messages, maxInputTokens: 8_192 });
  assert.equal(result.ok, false);
  assert.equal(result.messages.at(-1)?.role, "tool");
});
