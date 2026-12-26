import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { TaskPlanRepository } from "../src/planning/task-plan.repository.js";
import { TaskPlanningService, isTaskPlanningIntent, isTaskPlanAcceptanceIntent, extractTaskStepReport, extractTaskStepVerification, extractTaskStepVerificationDecision } from "../src/planning/task-planning.service.js";
import { ExternalToolRegistry } from "../src/external-tools/external-tool.registry.js";
import { ModelService } from "../src/model/model.service.js";
import type { ModelProvider } from "../src/model/model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent } from "../src/model/model.types.js";
import { fitOllamaContext } from "../src/model/ollama-context-budget.js";

const directories: string[] = [];
const config = { deepseekModelId: "deepseek-flash", defaultTimeoutMs: 10_000, defaultMaxOutputTokens: 256, defaultReasoning: "disabled" as const };
const validPlan = JSON.stringify({
  goal: "完成项目升级",
  steps: [
    { title: "审查现状", description: "核对现有模块和约束", dependencies: [], verificationCriteria: ["审查清单存在"], requiredCapability: "reasoning", riskLevel: "read_only" },
    { title: "验证方案", description: "用公开资料验证关键选择", dependencies: [1], verificationCriteria: ["来源可追溯"], requiredCapability: "public_read", riskLevel: "read_only", toolIntent: { toolId: "read_public_page", arguments: { url: "https://example.com" } } }
  ]
});
function setup(text = validPlan) {
  const directory = mkdtempSync(join(tmpdir(), "guifen-task-planner-"));
  directories.push(directory);
  const database = openDatabase(join(directory, "core.sqlite"));
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  const conversation = dialogue.createConversation("principal-a");
  const turn = dialogue.acceptUserMessage("principal-a", conversation.id, "plan-request-1", "帮我制定项目升级计划").turn;
  let calls = 0;
  let captured: ModelRequest | null = null;
  const provider: ModelProvider = {
    providerId: "fake",
    generate: async (request: ModelRequest): Promise<ModelResponse> => {
      calls += 1;
      captured = request;
      return {
        requestId: request.requestId, provider: "fake", model: "fake-model",
        providerResponseId: "fake-response", text, finishReason: "stop",
        usage: { inputTokens: 20, outputTokens: 40, totalTokens: 60, cacheHitInputTokens: 0, cacheMissInputTokens: 20, reasoningTokens: 0 },
        durationMs: 12
      };
    },
    stream: async function* (): AsyncIterable<ModelStreamEvent> {}
  };
  const model = new ModelService(provider, config);
  const repository = new TaskPlanRepository(database);
  const tools = new ExternalToolRegistry();
  tools.register({
    id: "read_public_page", description: "Read a public page", permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
    inputSchema: (value: unknown): value is { url: string } =>
      typeof value === "object" && value !== null && "url" in value &&
      typeof (value as { url?: unknown }).url === "string" &&
      (value as { url: string }).url.startsWith("https://"),
    execute: async input => ({ url: input.url, text: "read-only result" })
  });
  const planner = new TaskPlanningService(model, repository, tools);
  return { database, conversation, turn, planner, repository, getCalls: () => calls, getCaptured: () => captured };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("TaskPlanningService", () => {
  it("recognizes explicit planning requests without classifying ordinary conversation", () => {
    assert.equal(isTaskPlanningIntent("帮我制定一份实施计划"), true);
    assert.equal(isTaskPlanningIntent("把这个任务拆解成步骤"), true);
    assert.equal(isTaskPlanningIntent("你好，今天怎么样？"), false);
    assert.equal(isTaskPlanningIntent("解释一下 SQLite WAL"), false);
    assert.equal(isTaskPlanAcceptanceIntent("我接受这个计划"), true);
    assert.equal(isTaskPlanAcceptanceIntent("我暂不接受这个计划"), false);
    assert.equal(extractTaskStepReport("第一步还没完成"), null);
    assert.equal(extractTaskStepVerification("确认第一步验收不通过"), null);
    assert.deepEqual(extractTaskStepVerificationDecision("确认第一步验收未通过"), { stepNo: 1, outcome: "failed" });
    assert.deepEqual(extractTaskStepVerificationDecision("确认第一步验收通过"), { stepNo: 1, outcome: "passed" });
  });

  it("creates a validated, unaccepted plan and records a separate bounded model request", async () => {
    const state = setup();
    const planning = await state.planner.propose({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, requestId: "planner-test-request", userText: "帮我制定项目升级计划",
      contextMessages: [{ role: "system", content: "identity" }, { role: "user", content: "帮我制定项目升级计划" }]
    });
    const plan = planning.plan!;
    assert.equal(plan.status, "proposed");
    assert.equal(plan.steps.length, 2);
    assert.equal(plan.steps[1]?.dependencies[0], 1);
    assert.equal(state.getCalls(), 1);
    assert.equal(state.getCaptured()?.tools, undefined);
    assert.equal(state.getCaptured()?.requestId, "planner-test-request");
    const capturedMessages = state.getCaptured()?.messages ?? [];
    const plannerPromptIndex = capturedMessages.findIndex(message =>
      message.role === "system" && message.content.includes("任务规划提案器")
    );
    const currentUserIndex = capturedMessages.findIndex(message =>
      message.role === "user" && message.content === "帮我制定项目升级计划"
    );
    assert.ok(plannerPromptIndex >= 0 && plannerPromptIndex < currentUserIndex);
    assert.match(capturedMessages[plannerPromptIndex]?.content ?? "", /web_search\(query\)/);
    assert.doesNotMatch(capturedMessages[plannerPromptIndex]?.content ?? "", /"parameters":\{"type":"object"/);
    const replay = await state.planner.propose({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, requestId: "planner-test-request", userText: "帮我制定项目升级计划",
      contextMessages: [{ role: "user", content: "帮我制定项目升级计划" }]
    });
    assert.equal(replay.plan?.id, plan.id);
    assert.equal(state.getCalls(), 1);
    state.database.close();
  });

  it("fits a planning request with long prior history inside the Ollama input budget", async () => {
    const state = setup();
    const current = "帮我制定项目升级计划";
    const history = [
      { role: "system" as const, content: "safety", contextPriority: "required" as const },
      { role: "system" as const, content: "identity", contextPriority: "required" as const },
      ...Array.from({ length: 8 }, (_, index) => [
        { role: "user" as const, content: "旧问题 " + index + "。" + "背景资料".repeat(250), contextPriority: "optional" as const },
        { role: "assistant" as const, content: "旧回答 " + index + "。" + "解释内容".repeat(250), contextPriority: "optional" as const }
      ]).flat(),
      { role: "user" as const, content: current, contextPriority: "required" as const }
    ];
    await state.planner.propose({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, requestId: "planner-budget-test", userText: current,
      contextMessages: history
    });
    const captured = state.getCaptured();
    assert.ok(captured);
    const fitted = fitOllamaContext({ messages: captured.messages, maxOutputTokens: 512 });
    assert.equal(fitted.ok, true, `estimated ${fitted.estimatedInputTokens}/${fitted.maxInputTokens}`);
    assert.ok(fitted.messages.some(message => message.role === "system" && message.content.includes("任务规划提案器")));
    assert.ok(fitted.messages.some(message => message.role === "user" && message.content === current));
    assert.equal(fitted.messages.some(message => message.content.includes("旧问题 0")), false);
    state.database.close();
  });

  it("rejects dependency cycles, forward references, and malformed model output", async () => {
    const invalid = JSON.stringify({
      goal: "invalid",
      steps: [
        { title: "one", description: "step one", dependencies: [2], verificationCriteria: ["done"], requiredCapability: "reasoning", riskLevel: "read_only" },
        { title: "two", description: "step two", dependencies: [1], verificationCriteria: ["done"], requiredCapability: "reasoning", riskLevel: "read_only" }
      ]
    });
    const state = setup(invalid);
    const invalidResult = await state.planner.propose({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, requestId: "planner-test-request", userText: "帮我制定项目升级计划",
      contextMessages: [{ role: "user", content: "帮我制定项目升级计划" }]
    });
    assert.equal(invalidResult.plan, null);
    assert.equal(invalidResult.errorCode, "TASK_PLAN_DEPENDENCIES_INVALID");
    assert.equal(state.repository.listPlans("principal-a").length, 0);
    state.database.close();
  });

  it("rejects a model-proposed tool outside the allowlisted public-read registry", async () => {
    const invalid = JSON.stringify({
      goal: "invalid",
      steps: [
        { title: "delete", description: "delete a file", dependencies: [], verificationCriteria: ["done"], requiredCapability: "public_read", riskLevel: "read_only", toolIntent: { toolId: "delete_file", arguments: { path: "/tmp/test" } } },
        { title: "check", description: "check result", dependencies: [1], verificationCriteria: ["done"], requiredCapability: "reasoning", riskLevel: "read_only" }
      ]
    });
    const state = setup(invalid);
    const result = await state.planner.propose({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, requestId: "planner-test-request", userText: "帮我制定计划",
      contextMessages: [{ role: "user", content: "帮我制定计划" }]
    });
    assert.equal(result.plan, null);
    assert.equal(result.errorCode, "TASK_PLAN_PUBLIC_READ_TOOL_INTENT_INVALID");
    state.database.close();
  });

  it("does not accept a write-capable plan step disguised as read-only", async () => {
    const invalid = JSON.stringify({
      goal: "invalid",
      steps: [
        { title: "write", description: "修改生产设置", dependencies: [], verificationCriteria: ["设置已修改"], requiredCapability: "user_action", riskLevel: "read_only" },
        { title: "check", description: "检查", dependencies: [1], verificationCriteria: ["检查完成"], requiredCapability: "reasoning", riskLevel: "read_only" }
      ]
    });
    const state = setup(invalid);
    const invalidResult = await state.planner.propose({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, requestId: "planner-test-request", userText: "帮我制定计划",
      contextMessages: [{ role: "user", content: "帮我制定计划" }]
    });
    assert.equal(invalidResult.plan, null);
    assert.equal(invalidResult.errorCode, "TASK_PLAN_ACTION_RISK_MISMATCH");
    state.database.close();
  });
});
