import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../src/database.js";
import { ModelRoutingRepository } from "../src/model/model-routing.repository.js";
import { classifyModelTask, resolveModelRoute } from "../src/model/model-routing.js";
import type { ModelMessage } from "../src/model/model.types.js";

function messages(content: string): ModelMessage[] {
  return [{ role: "user", content }];
}

test("classifies ordinary chat, tool-grounded, research, planning and complex tasks", () => {
  assert.deepEqual(classifyModelTask({ messages: messages("你好呀") }), {
    taskType: "conversation", complexity: "low"
  });
  assert.deepEqual(classifyModelTask({ messages: messages("郑州今天的天气怎么样") }), {
    taskType: "tool_grounded", complexity: "medium"
  });
  assert.deepEqual(classifyModelTask({ messages: messages("请研究 Docker Compose 最新版本并核实官方发布记录") }), {
    taskType: "research", complexity: "high"
  });
  assert.deepEqual(classifyModelTask({ messages: messages("帮我规划一个分阶段实施计划") }), {
    taskType: "planning", complexity: "high"
  });
  assert.deepEqual(classifyModelTask({ messages: messages("比较两种架构并分析取舍") }), {
    taskType: "complex_reasoning", complexity: "high"
  });
});

test("automatic routing is opt-in and chooses price-verified DeepSeek models by task complexity", () => {
  const simple = resolveModelRoute({
    requestId: "route-simple", providerId: "deepseek", selectedModelId: "deepseek-flash",
    messages: messages("你好"), enabled: false
  });
  assert.equal(simple.mode, "disabled");
  assert.equal(simple.selectedModelId, "deepseek-flash");

  const enabledSimple = resolveModelRoute({
    requestId: "route-simple-enabled", providerId: "deepseek", selectedModelId: "deepseek-v4-pro",
    messages: messages("你好"), enabled: true
  });
  assert.equal(enabledSimple.mode, "automatic");
  assert.equal(enabledSimple.selectedModelId, "deepseek-flash");

  const complex = resolveModelRoute({
    requestId: "route-complex", providerId: "deepseek", selectedModelId: "deepseek-flash",
    messages: messages("请比较方案、分析约束并给出详细架构设计"), enabled: true
  });
  assert.equal(complex.selectedModelId, "deepseek-v4-pro");
  assert.equal(complex.complexity, "high");
  assert.equal(complex.reasoningMode, "enabled");
  assert.equal(complex.maxOutputTokens, 2_048);
});

test("does not automatically switch providers or models with unverified tool/search capability", () => {
  const providerPinned = resolveModelRoute({
    requestId: "route-openai", providerId: "openai", selectedModelId: "gpt-5.4-mini",
    messages: messages("分析复杂问题"), enabled: true
  });
  assert.equal(providerPinned.mode, "provider_pinned");
  assert.equal(providerPinned.selectedModelId, "gpt-5.4-mini");

  const toolCallsSupported = resolveModelRoute({
    requestId: "route-tools", providerId: "deepseek", selectedModelId: "deepseek-flash",
    messages: messages("研究这个问题"), tools: [{}], enabled: true
  });
  assert.equal(toolCallsSupported.mode, "automatic");
  assert.equal(toolCallsSupported.selectedModelId, "deepseek-v4-pro");

  const searchPinned = resolveModelRoute({
    requestId: "route-search", providerId: "deepseek", selectedModelId: "deepseek-flash",
    messages: messages("研究最新发布"), webSearch: true, enabled: true
  });
  assert.equal(searchPinned.mode, "capability_pinned");
});

test("routing settings default off and route decisions are persisted without prompt content", () => {
  const database = openDatabase(":memory:");
  try {
    const repository = new ModelRoutingRepository(database);
    assert.deepEqual(repository.getSettings(), { enabled: false, updatedAt: null });
    assert.equal(repository.setEnabled(true, "lan-admin").enabled, true);
    repository.recordDecision("route-audit-1", {
      policyVersion: "p5.1", mode: "automatic", taskType: "complex_reasoning",
      complexity: "high", providerId: "deepseek", requestedModelId: "deepseek-flash",
      selectedModelId: "deepseek-v4-pro", reason: "high_complexity_task_uses_price_verified_reasoning_model",
      reasoningMode: "enabled", maxOutputTokens: 2_048
    });
    repository.recordBudgetGate("route-audit-1", "allowed");
    const decisions = repository.listDecisions();
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0]?.selectedModelId, "deepseek-v4-pro");
    assert.equal(decisions[0]?.reasoningMode, "enabled");
    assert.equal(decisions[0]?.maxOutputTokens, 2_048);
    assert.equal(decisions[0]?.budgetGateResult, "allowed");
    assert.equal(JSON.stringify(decisions).includes("你好"), false);
    assert.throws(() => repository.listDecisions(101), /LIMIT_INVALID/);
  } finally {
    database.close();
  }
});
