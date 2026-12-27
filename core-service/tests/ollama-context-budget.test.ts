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

test("preserves required long-term memory while dropping optional continuity under Ollama budget pressure", () => {
  const memory = "confirmed memory ".repeat(200);
  const messages: ModelMessage[] = [
    { role: "system", content: "safety", contextPriority: "required" },
    { role: "system", content: "identity", contextPriority: "required" },
    { role: "system", content: memory, contextPriority: "required" },
    { role: "system", content: "optional continuity ".repeat(2_000), contextPriority: "optional" },
    { role: "user", content: "current request", contextPriority: "required" }
  ];
  const result = fitOllamaContext({
    messages, maxOutputTokens: 512, maxInputTokens: 1_100
  });
  assert.equal(result.ok, true);
  assert.ok(result.messages.some(message => message.content === memory));
  assert.equal(result.messages.some(message => message.content.includes("optional continuity")), false);
  assert.ok(result.estimatedInputTokens <= result.maxInputTokens);
});

test("fails closed rather than silently dropping required memory when provider budget is too small", () => {
  const memory = "已确认的长期项目记忆。".repeat(2_000);
  const messages: ModelMessage[] = [
    { role: "system", content: "safety", contextPriority: "required" },
    { role: "system", content: "identity", contextPriority: "required" },
    { role: "system", content: memory, contextPriority: "required" },
    { role: "user", content: "current request", contextPriority: "required" }
  ];
  const result = fitModelContext({ messages, maxInputTokens: 512 });
  assert.equal(result.ok, false);
  assert.ok(result.messages.some(message => message.content === memory));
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
