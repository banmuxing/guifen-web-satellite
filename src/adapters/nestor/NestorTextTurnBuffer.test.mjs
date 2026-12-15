import assert from "node:assert/strict";
import test from "node:test";
import { NestorTextTurnBuffer } from "./NestorTextTurnBuffer.ts";

test("buffers ordered partial text and emits the complete turn only at final", () => {
  const completed = [];
  const buffer = new NestorTextTurnBuffer((text) => completed.push(text));

  buffer.push("你好，", false);
  buffer.push("我在。", false);
  assert.deepEqual(completed, []);

  buffer.push("有什么需要？", true);
  assert.deepEqual(completed, ["你好，我在。有什么需要？"]);
});

test("a final-only turn is emitted unchanged", () => {
  const completed = [];
  const buffer = new NestorTextTurnBuffer((text) => completed.push(text));
  buffer.push("收到。", true);
  assert.deepEqual(completed, ["收到。"]);
});

test("reset discards an unfinished turn after a disconnected link", () => {
  const completed = [];
  const buffer = new NestorTextTurnBuffer((text) => completed.push(text));
  buffer.push("旧连接的半段", false);
  buffer.reset();
  buffer.push("新连接的完整回复", true);
  assert.deepEqual(completed, ["新连接的完整回复"]);
});

test("consecutive final turns never leak fragments into each other", () => {
  const completed = [];
  const buffer = new NestorTextTurnBuffer((text) => completed.push(text));
  buffer.push("第一条", true);
  buffer.push("第二条", true);
  assert.deepEqual(completed, ["第一条", "第二条"]);
});
