import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDeepSeekDsmlToolCalls, normalizeModelToolCalls, serializeModelMessages } from "../src/model/model.tool-calls.js";
const serializer = { serializeModelMessages };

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

test("parses DeepSeek V4.1 DSML calls with raw string parameters", () => {
  const content = [
    "<｜DSML｜ calls>",
    '<｜DSML｜ invoke name="read_public_page">',
    '<｜DSML｜ parameter name="url" string="true">https://github.com/searxng/searxng/releases</｜DSML｜ parameter>',
    "</｜DSML｜ invoke>",
    "</｜DSML｜ calls>"
  ].join("\n");
  const calls = normalizeDeepSeekDsmlToolCalls(content, new Set(["read_public_page"]), "request-123");
  assert.deepEqual(calls, [{
    id: "dsml_request-123_0",
    name: "read_public_page",
    arguments: "{\"url\":\"https://github.com/searxng/searxng/releases\"}"
  }]);
});

test("parses legacy DSML tags and JSON parameters", () => {
  const content = '<｜DSML｜tool_calls><｜DSML｜invoke name="example_tool"><｜DSML｜parameter name="options" string="false">{"limit":2,"enabled":true}</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜tool_calls>';
  const calls = normalizeDeepSeekDsmlToolCalls(content, new Set(["example_tool"]), "legacy");
  assert.deepEqual(calls?.map(call => JSON.parse(call.arguments)), [{ options: { limit: 2, enabled: true } }]);
});

test("rejects unexposed tools, duplicate parameters, malformed JSON and trailing text", () => {
  const allowed = new Set(["read_public_page"]);
  assert.throws(() => normalizeDeepSeekDsmlToolCalls(
    '<｜DSML｜ calls><｜DSML｜ invoke name="shell_exec"></｜DSML｜ invoke></｜DSML｜ calls>',
    allowed, "bad-tool"
  ));
  assert.throws(() => normalizeDeepSeekDsmlToolCalls(
    '<｜DSML｜ calls><｜DSML｜ invoke name="read_public_page"><｜DSML｜ parameter name="url" string="true">https://example.com</｜DSML｜ parameter><｜DSML｜ parameter name="url" string="true">https://other.com</｜DSML｜ parameter></｜DSML｜ invoke></｜DSML｜ calls>',
    allowed, "duplicate"
  ));
  assert.throws(() => normalizeDeepSeekDsmlToolCalls(
    '<｜DSML｜ calls><｜DSML｜ invoke name="read_public_page"><｜DSML｜ parameter name="url" string="false">not-json</｜DSML｜ parameter></｜DSML｜ invoke></｜DSML｜ calls>',
    allowed, "bad-json"
  ));
  assert.throws(() => normalizeDeepSeekDsmlToolCalls(
    '<｜DSML｜ calls><｜DSML｜ invoke name="read_public_page"></｜DSML｜ invoke></｜DSML｜ calls>extra text',
    allowed, "trailing"
  ));
});

test("parses an unexposed DSML call only when the exhausted-budget policy is explicit", () => {
  const content = '<｜DSML｜ calls><｜DSML｜ invoke name="read_public_page"><｜DSML｜ parameter name="url" string="true">https://example.com</｜DSML｜ parameter></｜DSML｜ invoke></｜DSML｜ calls>';
  assert.throws(() => normalizeDeepSeekDsmlToolCalls(content, new Set(), "strict"));
  const calls = normalizeDeepSeekDsmlToolCalls(content, new Set(), "exhausted", true);
  assert.equal(calls?.[0]?.name, "read_public_page");
  assert.deepEqual(JSON.parse(calls?.[0]?.arguments ?? "{}"), { url: "https://example.com" });
});

test("parses DSML after a natural-language lead-in", () => {
  const content = [
    "我先把这轮的检索直接做完，再给结论。",
    '<｜｜DSML｜｜ calls>',
    '<｜｜DSML｜｜ invoke name="web_search">',
    '<｜｜DSML｜｜ parameter name="query" string="true">SearXNG official GitHub Releases</｜｜DSML｜｜ parameter>',
    "</｜｜DSML｜｜ invoke>",
    "</｜｜DSML｜｜ calls>"
  ].join("\n");
  const calls = normalizeDeepSeekDsmlToolCalls(content, new Set(["web_search"]), "lead-in");
  assert.equal(calls?.[0]?.name, "web_search");
  assert.deepEqual(JSON.parse(calls?.[0]?.arguments ?? "{}"), {
    query: "SearXNG official GitHub Releases"
  });
});

test("returns null for ordinary assistant prose", () => {
  assert.equal(normalizeDeepSeekDsmlToolCalls("我可以使用 read_public_page 工具。", new Set(["read_public_page"]), "plain"), null);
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


test("accepts the doubled visible DSML delimiter used by the chat transcript and keeps prototype keys inert", () => {
  const content = '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="example_tool"><｜｜DSML｜｜ parameter name="__proto__" string="true">safe-value</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>';
  const calls = normalizeDeepSeekDsmlToolCalls(content, new Set(["example_tool"]), "double");
  assert.equal(JSON.parse(calls?.[0]?.arguments ?? "{}")["__proto__"], "safe-value");
});

test("preserves structured page provenance identically in the shared provider message serializer", () => {
  const { serializeModelMessages } = requireToolCallSerializer();
  const toolResult = {
    toolId: "read_public_page",
    ok: true,
    data: {
      requestedUrl: "https://docs.example.test/releases",
      redirects: [{ statusCode: 301, from: "https://docs.example.test/releases", to: "https://github.com/example/project/releases" }],
      url: "https://github.com/example/project/releases",
      statusCode: 200,
      sourceEvidence: [{ url: "https://github.com/example/project/releases" }],
      text: "release body"
    }
  };
  const serialized = serializeModelMessages([{ role: "tool", toolCallId: "read_1", content: JSON.stringify(toolResult) }]);
  assert.deepEqual(serialized, [{
    role: "tool",
    tool_call_id: "read_1",
    content: JSON.stringify(toolResult)
  }]);
});

function requireToolCallSerializer(): typeof import("../src/model/model.tool-calls.js") {
  // Static import below is used by both DeepSeek and OpenAI-compatible adapters.
  return serializer;
}
