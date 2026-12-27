import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembleContext, CONTEXT_MAX_CHARACTERS } from "../src/cognition/context-manager.js";
import type { ModelMessage } from "../src/model/model.types.js";

const system = "安全规则";
const identity = "桂芬儿人格投影";
const user = (content: string): ModelMessage => ({ role: "user", content });
const assistant = (content: string): ModelMessage => ({ role: "assistant", content });

describe("Core Context Manager v1", () => {
  it("keeps mandatory safety, identity and current user content in order", () => {
    const result = assembleContext({
      safetyContext: system,
      identityContext: identity,
      memoryMessage: null,
      history: [user("之前的问题"), assistant("之前的回答"), user("当前问题")]
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.messages.map(message => message.content), [
      system, identity, "之前的问题", "之前的回答", "当前问题"
    ]);
    assert.equal(result.policyVersion, 2);
  });

  it("prioritizes confirmed memory before continuity and history when it fits", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      continuityMessage: { role: "system", content: "历史摘要" },
      memoryMessage: { role: "system", content: "长期记忆" },
      history: [user("当前问题")]
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.messages.map(message => message.content), [
      "S", "I", "长期记忆", "历史摘要", "当前问题"
    ]);
    assert.equal(result.continuityIncluded, true);
    assert.equal(result.memoryIncluded, true);
    assert.equal(result.messages[2]?.contextPriority, "required");
  });

  it("drops optional continuity before it can displace mandatory current content", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      continuityMessage: { role: "system", content: "C".repeat(50) },
      memoryMessage: null,
      maxCharacters: 10,
      history: [user("now")]
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.continuityIncluded, false);
    assert.equal(result.messages.at(-1)?.content, "now");
  });

  it("drops old dialogue in complete user/assistant groups under pressure", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      memoryMessage: null,
      maxCharacters: 20,
      history: [user("old-user"), assistant("old-answer"), user("new-user")]
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.messages.map(message => message.content), ["S", "I", "new-user"]);
    assert.equal(result.droppedHistoryMessages, 2);
  });

  it("fails closed when required memory cannot fit with safety, identity and current content", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      memoryMessage: { role: "system", content: "M".repeat(50) },
      maxCharacters: 10,
      history: [user("now")]
    });
    assert.deepEqual(result, {
      ok: false,
      policyVersion: 2,
      errorCode: "CONTEXT_REQUIRED_SECTIONS_EXCEED_BUDGET"
    });
  });

  it("drops optional continuity rather than displacing required memory", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      memoryMessage: { role: "system", content: "M" },
      continuityMessage: { role: "system", content: "C".repeat(50) },
      maxCharacters: 6,
      history: [user("now")]
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.memoryIncluded, true);
    assert.equal(result.continuityIncluded, false);
    assert.ok(result.messages.some(message => message.content === "M" && message.contextPriority === "required"));
  });

  it("rejects a request when mandatory context exceeds the budget", () => {
    const result = assembleContext({
      safetyContext: "S".repeat(10),
      identityContext: "I",
      memoryMessage: null,
      maxCharacters: 10,
      history: [user("now")]
    });
    assert.deepEqual(result, {
      ok: false,
      policyVersion: 1,
      errorCode: "CONTEXT_REQUIRED_SECTIONS_EXCEED_BUDGET"
    });
  });

  it("rejects a history without a current user message", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      memoryMessage: null,
      history: [assistant("orphan")]
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.errorCode, "CONTEXT_CURRENT_USER_MESSAGE_MISSING");
  });

  it("uses a bounded character estimate and exposes the dropped count", () => {
    const result = assembleContext({
      safetyContext: "S",
      identityContext: "I",
      memoryMessage: null,
      maxCharacters: CONTEXT_MAX_CHARACTERS,
      history: [user("old"), assistant("reply"), user("current")]
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.ok(result.characterCount <= CONTEXT_MAX_CHARACTERS);
    assert.equal(result.retainedHistoryMessages + result.droppedHistoryMessages, 3);
  });
});
