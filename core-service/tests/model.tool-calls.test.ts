import assert from "node:assert/strict";
import test from "node:test";
import { normalizeModelToolCalls } from "../src/model/model.tool-calls.js";

test("normalizes valid provider function calls without parsing arguments", () => {
  const calls = normalizeModelToolCalls([{
    id: "call_123",
    type: "function",
    function: { name: "web_search", arguments: "{\"query\":\"weather\"}" }
  }]);
  assert.deepEqual(calls, [{
    id: "call_123",
    name: "web_search",
    arguments: "{\"query\":\"weather\"}"
  }]);
});

test("rejects malformed, duplicate, oversized and excessive tool calls", () => {
  assert.throws(() => normalizeModelToolCalls([{ id: "x", type: "function", function: { name: "Bad Name", arguments: "{}" } }]));
  assert.throws(() => normalizeModelToolCalls([
    { id: "same", type: "function", function: { name: "web_search", arguments: "{}" } },
    { id: "same", type: "function", function: { name: "web_fetch", arguments: "{}" } }
  ]));
  assert.throws(() => normalizeModelToolCalls([{ id: "x", type: "function", function: { name: "web_search", arguments: "x".repeat(16_385) } }]));
  assert.throws(() => normalizeModelToolCalls(Array.from({ length: 17 }, (_, index) => ({
    id: String(index), type: "function", function: { name: "web_search", arguments: "{}" }
  }))));
});


test("serializes assistant tool calls and tool results for compatible providers", async () => {
  const { serializeModelMessages } = await import("../src/model/model.tool-calls.js");
  const messages = serializeModelMessages([
    { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "weather_lookup", arguments: "{\"location\":\"Shanghai\"}" }] },
    { role: "tool", toolCallId: "call_1", content: "{\"ok\":true}" }
  ]);
  assert.deepEqual(messages, [
    {
      role: "assistant",
      content: null,
      tool_calls: [{
        id: "call_1",
        type: "function",
        function: { name: "weather_lookup", arguments: "{\"location\":\"Shanghai\"}" }
      }]
    },
    { role: "tool", tool_call_id: "call_1", content: "{\"ok\":true}" }
  ]);
});
