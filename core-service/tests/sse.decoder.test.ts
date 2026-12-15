import assert from "node:assert/strict";
import test from "node:test";
import { ServerSentEventDecoder } from "../src/model/sse.decoder.js";

test("decodes events split across arbitrary chunk boundaries", () => {
  const decoder = new ServerSentEventDecoder();
  assert.deepEqual(decoder.push("data: {\"text\":"), []);
  assert.deepEqual(decoder.push("\"你好\"}\r"), []);
  assert.deepEqual(decoder.push("\n\r\ndata: [DONE]\n\n"), ['{"text":"你好"}', "[DONE]"]);
});

test("joins multiple data lines and ignores comments and unrelated fields", () => {
  const decoder = new ServerSentEventDecoder();
  assert.deepEqual(
    decoder.push(": keepalive\nevent: message\nid: 7\ndata: first\ndata: second\n\n"),
    ["first\nsecond"]
  );
});

test("supports LF and CR-only event separators and flushes a final unterminated frame", () => {
  const decoder = new ServerSentEventDecoder();
  assert.deepEqual(decoder.push("data: one\n\ndata: two\r\r"), ["one", "two"]);
  assert.deepEqual(decoder.push("data: three"), []);
  assert.deepEqual(decoder.finish(), ["three"]);
  assert.deepEqual(decoder.finish(), []);
});

test("ignores frames without data fields", () => {
  const decoder = new ServerSentEventDecoder();
  assert.deepEqual(decoder.push(": heartbeat\n\nevent: ping\n\n"), []);
});
