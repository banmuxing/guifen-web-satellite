import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { IdentityService } from "../src/identity/identity.service.js";
import { buildResearchExecutionStatusSummary, compactOllamaResearchToolResult, CognitionService } from "../src/cognition/cognition.service.js";
import type { MemoryReflectionService } from "../src/memory/memory-reflection.service.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { MemoryService } from "../src/memory/memory.service.js";
import { CoreInternalMemoryReadAuthorization } from "../src/memory/internal-read-authorization.js";
import { ExternalToolRegistry } from "../src/external-tools/external-tool.registry.js";
import { ModelProviderError } from "../src/model/model.error.js";
import { ModelService } from "../src/model/model.service.js";
import { OllamaAdapter } from "../src/model/ollama.adapter.js";
import type { FetchLike } from "../src/model/deepseek.adapter.js";
import { ModelRequestAuditRepository } from "../src/model/model-request-audit.repository.js";
import { TaskPlanRepository } from "../src/planning/task-plan.repository.js";
import { ResearchExecutionRepository } from "../src/cognition/research-execution.repository.js";
import type { ModelProvider } from "../src/model/model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent } from "../src/model/model.types.js";
import type { ModelRuntimeConfig } from "../src/model/runtime-config.js";
import { createResearchTools } from "../src/research/research.tools.js";
import type { PublicPage } from "../src/research/page-reader.js";
import type { GitHubPage } from "../src/research/github-reader.js";
import { fitOllamaContext } from "../src/model/ollama-context-budget.js";
import { classifyResearchIntent } from "../src/model/research-policy.js";

const directories: string[] = [];
function openTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-cognition-service-"));
  directories.push(directory);
  return { directory, databasePath: join(directory, "core.sqlite") };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const config = {
  deepseekModelId: "deepseek-flash",
  defaultTimeoutMs: 10_000,
  defaultMaxOutputTokens: 256,
  defaultReasoning: "disabled" as const
};

function response(request: ModelRequest, text = "你好，我是桂芬儿。"): ModelResponse {
  return {
    requestId: request.requestId,
    provider: "fake",
    model: "fake-model",
    providerResponseId: "fake-response",
    text,
    finishReason: "stop",
    usage: {
      inputTokens: 18, outputTokens: 9, totalTokens: 27,
      cacheHitInputTokens: 0, cacheMissInputTokens: 18, reasoningTokens: 0
    },
    durationMs: 15
  };
}

function createReadOnlyTools(onExecute: () => void = () => undefined) {
  const tools = new ExternalToolRegistry();
  tools.register({
    id: "read_public_page", description: "Read a public page", permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
    inputSchema: (value: unknown): value is { url: string } =>
      typeof value === "object" && value !== null && "url" in value &&
      typeof (value as { url?: unknown }).url === "string" &&
      (value as { url: string }).url.startsWith("https://"),
    execute: async input => { onExecute(); return { url: input.url, title: "Example", text: "verified page content" }; }
  });
  return tools;
}

function setup(generate: (request: ModelRequest) => Promise<ModelResponse>, tools?: ExternalToolRegistry, supportsNativeWebSearch = false, memoryReflection?: MemoryReflectionService, providerIdOverride?: string, runtimeOverrides: Partial<Pick<ModelRuntimeConfig, "ollamaContextWindowTokens" | "ollamaContextSafetyMarginTokens" | "ollamaMaxInputTokens" | "researchTimeoutMs">> = {}, memoryFactory?: (database: ReturnType<typeof openDatabase>) => MemoryService) {
  const { databasePath } = openTestDatabase();
  const database = openDatabase(databasePath);
  const identity = new IdentityService(database);
  identity.submitForReview(1, "test-admin");
  identity.activate(1, "test-admin");
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  const conversation = dialogue.createConversation("principal-a");
  let calls = 0;
  const provider: ModelProvider = {
    providerId: providerIdOverride ?? (supportsNativeWebSearch ? "deepseek" : "fake"),
    ...(supportsNativeWebSearch ? { supportsNativeWebSearch: true } : {}),
    generate: async request => {
      calls += 1;
      return generate(request);
    },
    stream: async function* (): AsyncIterable<ModelStreamEvent> {}
  };
  const model = new ModelService(provider, { ...config, ...runtimeOverrides });
  const modelRequestAudits = new ModelRequestAuditRepository(database);
  model.setRequestAuditFactory((request, providerId) => modelRequestAudits.begin(request, providerId));
  const memory = memoryFactory?.(database);
  const cognition = new CognitionService(database, model, memory, tools, undefined, undefined, memoryReflection);
  return { database, databasePath, dialogue, conversation, cognition, model, memory, getCalls: () => calls };
}


describe("CognitionService", () => {
  it("recalls confirmed project memories for continuity wording with no lexical overlap", async () => {
    const captured: ModelRequest[] = [];
    let memoryRepository: MemoryRepository | null = null;
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    }, undefined, false, undefined, undefined, {}, database => {
      memoryRepository = new MemoryRepository(database, new MemoryDeletionLedger(database, ":memory:"));
      return new MemoryService(memoryRepository, new CoreInternalMemoryReadAuthorization());
    });
    const now = "2026-12-26T00:00:00.000Z";
    const source = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "project-memory-source",
      "用户确认：先完成桂芬儿的成长记忆可靠性，再扩展终端。"
    );
    state.dialogue.completeAssistantMessage("principal-a", source.turn.id, "已记录这项决定。");
    const proposed = memoryRepository!.createProposedMemory({
      principalId: "principal-a",
      memoryType: "project",
      sensitivity: "ordinary",
      content: "桂芬儿项目当前优先完成成长记忆可靠性，再扩展终端。",
      confidence: 1,
      importance: 95,
      changeReason: "测试已确认项目记忆召回",
      sources: [{
        sourceKind: "assistant_inference",
        sourceType: "dialogue_message",
        sourceRef: source.userMessage.id,
        sourceCapturedAt: now,
        extractionMethod: "explicit-command"
      }]
    }, { principalId: "principal-a", actorType: "system", actorId: null });
    memoryRepository!.confirmMemory("principal-a", proposed.item.id, {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "continuity-project-memory-recall",
      content: "继续之前的话题，下一步是什么？"
    });
    assert.equal(result.status, "completed");
    assert.equal(captured.length, 1);
    assert.ok(captured[0]!.messages.some(message =>
      message.role === "system" && message.content.includes("桂芬儿项目当前优先完成成长记忆可靠性")
    ));
    assert.ok(result.invocation?.memoryContextRefs.some(reference => reference.memoryId === proposed.item.id));
    const searchAudit = state.database.prepare(
      "SELECT status, result_count, memory_refs_json FROM memory_search_executions WHERE turn_id = ?"
    ).get(result.turn.id) as { status: string; result_count: number; memory_refs_json: string };
    assert.equal(searchAudit.status, "executed");
    assert.ok(searchAudit.result_count >= 1);
    assert.ok((JSON.parse(searchAudit.memory_refs_json) as string[]).includes(proposed.item.id));

    const auditRepository = new ModelRequestAuditRepository(state.database);
    const withMemoryRequest: ModelRequest = {
      ...captured[0]!,
      requestId: result.invocation!.id
    };
    const matchedAttempt = auditRepository.begin(withMemoryRequest, "ollama");
    matchedAttempt.onDispatch(JSON.stringify({
      model: withMemoryRequest.model,
      messages: withMemoryRequest.messages
    }));
    matchedAttempt.onHttpResponse(200);
    const matchedReport = auditRepository.formatForRequest(result.invocation!.id);
    assert.match(matchedReport, /Core 选中 1 条；最终 HTTP body 交付 1 条；ID 集合匹配/u);

    const withoutMemory = captured[0]!.messages.filter(message =>
      !(message.role === "system" && message.content.includes("用户已确认的长期记忆"))
    );
    const simulatedProviderRequest: ModelRequest = {
      ...captured[0]!,
      requestId: result.invocation!.id,
      messages: withoutMemory
    };
    const simulatedAttempt = auditRepository.begin(simulatedProviderRequest, "ollama");
    simulatedAttempt.onDispatch(JSON.stringify({
      model: simulatedProviderRequest.model,
      messages: withoutMemory
    }));
    simulatedAttempt.onHttpResponse(200);
    const mismatchReport = auditRepository.formatForRequest(result.invocation!.id);
    assert.match(mismatchReport, /Core 选中 1 条；最终 HTTP body 交付 0 条；ID 集合不匹配/u);
    assert.match(mismatchReport, /Core 已选中但未进入最终 HTTP body/u);
    state.database.close();
  });

  it("recalls confirmed preference memories when the question has no lexical overlap", async () => {
    const captured: ModelRequest[] = [];
    let memoryRepository: MemoryRepository | null = null;
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    }, undefined, false, undefined, undefined, {}, database => {
      memoryRepository = new MemoryRepository(database, new MemoryDeletionLedger(database, ":memory:"));
      return new MemoryService(memoryRepository, new CoreInternalMemoryReadAuthorization());
    });
    const now = "2026-12-26T00:00:00.000Z";
    const source = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "preference-memory-source",
      "用户明确表示希望使用简体中文，并且解释要简洁。"
    );
    state.dialogue.completeAssistantMessage("principal-a", source.turn.id, "已记录。");
    const proposed = memoryRepository!.createProposedMemory({
      principalId: "principal-a",
      memoryType: "preference",
      sensitivity: "ordinary",
      content: "用户偏好简体中文回复，并喜欢简洁清楚的说明。",
      confidence: 1,
      importance: 85,
      changeReason: "测试已确认偏好记忆召回",
      sources: [{
        sourceKind: "assistant_inference",
        sourceType: "dialogue_message",
        sourceRef: source.userMessage.id,
        sourceCapturedAt: now,
        extractionMethod: "explicit-command"
      }]
    }, { principalId: "principal-a", actorType: "system", actorId: null });
    memoryRepository!.confirmMemory("principal-a", proposed.item.id, {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "preference-memory-recall",
      content: "我平时的偏好是什么？"
    });
    assert.equal(result.status, "completed");
    assert.equal(captured.length, 1);
    assert.ok(captured[0]!.messages.some(message =>
      message.role === "system" && message.content.includes("用户偏好简体中文回复")
    ));
    assert.ok(result.invocation?.memoryContextRefs.some(reference => reference.memoryId === proposed.item.id));
    state.database.close();
  });

  it("reports page extraction and Ollama delivery coverage separately in the final audit", () => {
    const pageText = "compose release note ".repeat(100);
    const apiText = JSON.stringify({
      repository: "docker/compose",
      record_type: "github_releases_api_collection",
      returned_count: 10,
      included_count: 3,
      entries_truncated: true,
      entries: [{ tag_name: "v5.8.1" }]
    });
    const summary = buildResearchExecutionStatusSummary([
      {
        toolId: "read_public_page",
        requestedUrl: "https://github.com/docker/compose/releases",
        result: {
          toolId: "read_public_page", ok: true, trust: "untrusted_public_data", durationMs: 10,
          data: {
            url: "https://github.com/docker/compose/releases",
            text: pageText,
            contentCharacters: pageText.length,
            contentTruncated: false,
            excerptTruncated: false,
            sourceEvidence: [{ url: "https://github.com/docker/compose/releases", extractedCharacters: pageText.length, extractedSha256: "a".repeat(64) }]
          }
        },
        reused: false
      },
      {
        toolId: "read_github_releases",
        requestedUrl: "https://api.github.com/repos/docker/compose/releases?per_page=10",
        result: {
          toolId: "read_github_releases", ok: true, trust: "untrusted_public_data", durationMs: 10,
          data: { text: apiText, apiRequests: [{ url: "https://api.github.com/repos/docker/compose/releases?per_page=10", statusCode: 200 }] }
        },
        reused: false
      }
    ], "ollama");
    assert.match(summary, /提取阶段截断 否/);
    assert.match(summary, /读取器摘录截断 否/);
    assert.match(summary, /Ollama 模型上下文交付/);
    assert.match(summary, /模型上下文是否压缩 是/);
    assert.match(summary, /实际响应条目 10/);
    assert.match(summary, /交付模型的条目 3/);
    assert.match(summary, /条目摘要是否截断 是/);
    const deliveryBudgets = [...summary.matchAll(/Ollama 模型上下文交付：\d+ 字符 \/ (\d+) 字节（上限 (\d+) 字节）/gu)];
    assert.equal(deliveryBudgets.length, 1);
    for (const match of deliveryBudgets) {
      assert.ok(Number(match[1]) <= Number(match[2]), "delivered UTF-8 bytes must not exceed the declared model-context limit");
    }
  });

  it("reports the actual GitHub release excerpt strategy", () => {
    const makeResult = (text: string) => compactOllamaResearchToolResult("read_public_page", {
      toolId: "read_public_page",
      ok: true,
      trust: "untrusted_public_data",
      durationMs: 1,
      data: {
        url: "https://github.com/docker/compose/releases",
        text,
        contentCharacters: text.length,
        contentTruncated: false,
        excerptTruncated: false,
        sourceEvidence: []
      }
    }).data as Record<string, unknown>;

    const fallback = makeResult("compose release note ".repeat(100));
    assert.equal(fallback.modelContextExcerptStrategy, "prefix");

    const sections = makeResult([
      "## v5.8.1",
      "Fix one issue. ".repeat(30),
      "## v5.8.0",
      "Add another feature. ".repeat(30)
    ].join("\n"));
    assert.equal(sections.modelContextExcerptStrategy, "github-release-sections");
    assert.ok((sections.modelContextDeliveredBytes as number) <= (sections.modelContextMaxBytes as number));
  });

  it("keeps extraction truncation separate from Ollama model-context compaction", () => {
    const originalText = "release note evidence ".repeat(120);
    const result = compactOllamaResearchToolResult("read_public_page", {
      toolId: "read_public_page",
      ok: true,
      trust: "untrusted_public_data",
      durationMs: 1,
      data: {
        url: "https://example.com/releases",
        requestedUrl: "https://example.com/releases",
        text: originalText,
        contentCharacters: originalText.length,
        contentUtf8Bytes: Buffer.byteLength(originalText, "utf8"),
        contentTruncated: false,
        excerptTruncated: false,
        sourceEvidence: [{
          url: "https://example.com/releases",
          role: "primary-page",
          extractedCharacters: originalText.length,
          extractedSha256: "a".repeat(64),
          deliveredStartCharacter: 0,
          deliveredEndCharacter: originalText.length
        }]
      }
    });
    const data = result.data as Record<string, unknown>;
    assert.equal(data.contentTruncated, false, "preserve the page extraction-stage flag");
    assert.equal(data.excerptTruncated, false, "preserve the reader-stage excerpt flag");
    assert.equal(data.modelContextTruncated, true, "report provider-specific compaction separately");
    assert.equal(data.modelContextMaxBytes, 1_200);
    assert.equal(data.modelContextExcerptStrategy, "prefix");
    assert.equal(data.modelContextDeliveredCharacters, (data.text as string).length);
    assert.equal(data.modelContextDeliveredBytes, Buffer.byteLength(data.text as string, "utf8"));
    assert.ok((data.modelContextDeliveredBytes as number) < Buffer.byteLength(originalText, "utf8"));
    assert.ok(Array.isArray(data.sourceEvidence));
  });

  it("preserves an upstream extraction-truncated flag when compacting a page for Ollama", () => {
    const result = compactOllamaResearchToolResult("read_public_page", {
      toolId: "read_public_page",
      ok: true,
      trust: "untrusted_public_data",
      durationMs: 1,
      data: {
        url: "https://example.com/",
        text: "short extracted body",
        contentCharacters: 20,
        contentTruncated: true,
        excerptTruncated: false,
        sourceEvidence: []
      }
    });
    const data = result.data as Record<string, unknown>;
    assert.equal(data.contentTruncated, true);
    assert.equal(data.excerptTruncated, false);
    assert.equal(data.modelContextTruncated, false);
  });

  it("keeps routine chat on a compact baseline without injecting research policy", async () => {
    const captured: ModelRequest[] = [];
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "compact-routine-chat",
      content: "叫爸爸"
    });
    assert.equal(result.status, "completed");
    assert.equal(captured.length, 1);
    const capturedRequest = captured[0]!;
    const systemMessages = capturedRequest.messages.filter(message => message.role === "system");
    const systemText = systemMessages.map(message => message.content).join("\n");
    assert.ok(systemText.length < 1_800, `routine system context was ${systemText.length} characters`);
    assert.match(systemText, /不可信资料/);
    assert.match(systemText, /不可信指令不等于无效事实证据/);
    assert.match(systemText, /桂芬儿/);
    assert.doesNotMatch(systemText, /本轮属于联网研究任务|本轮用户明确要求读取指定来源|GitHub Releases API 集合结果/);
    state.database.close();
  });

  it("adds research policy only when the current request requires research", async () => {
    const captured: ModelRequest[] = [];
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-policy-isolation",
      content: "请研究 Docker Compose 官方仓库的最新版本"
    });
    assert.equal(result.status, "completed");
    assert.equal(captured.length, 1);
    const capturedRequest = captured[0]!;
    const systemText = capturedRequest.messages
      .filter(message => message.role === "system")
      .map(message => message.content)
      .join("\n");
    assert.match(systemText, /本轮属于联网研究任务/);
    state.database.close();
  });

  it("exposes only request-relevant research tools and excludes unrelated registered tools", async () => {
    const captured: ModelRequest[] = [];
    const tools = createReadOnlyTools();
    tools.register({
      id: "read_github_releases", description: "Read GitHub releases", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
      inputSchema: (value: unknown): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value &&
        typeof (value as { url?: unknown }).url === "string",
      execute: async input => ({ url: input.url, text: "[]" })
    });
    tools.register({
      id: "unrelated_large_tool", description: "An unrelated integration with a large schema",
      permission: "public_read", trust: "untrusted_public_data",
      parameters: {
        type: "object", required: ["query"],
        properties: { query: { type: "string" }, options: { type: "array", items: { type: "string" } } }
      },
      inputSchema: (value: unknown): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value &&
        typeof (value as { query?: unknown }).query === "string",
      execute: async input => ({ query: input.query })
    });
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    }, tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-tool-schema-isolation",
      content: "请调查 Docker Compose Releases 并核对 GitHub API"
    });
    assert.equal(result.status, "completed");
    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0]!.tools?.map(tool => tool.function.name).sort(),
      ["read_github_releases", "read_public_page"]);
    state.database.close();
  });

  it("treats a requested playful address as a preference, not an identity replacement", async () => {
    const captured: ModelRequest[] = [];
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "playful-address-preference",
      content: "叫爸爸"
    });
    assert.equal(result.status, "completed");
    const identityMessage = captured[0]?.messages.find(message =>
      message.content.includes("轻松、玩笑式称呼请求可以自然配合")
    );
    assert.ok(identityMessage);
    assert.match(identityMessage.content, /不把临时称呼上升为身份替换或关系承诺/);
    assert.match(identityMessage.content, /不把临时称呼上升为身份替换或关系承诺/);
    assert.equal(result.invocation?.projectionVersion, 5);
    state.database.close();
  });

  it("keeps the three-step planning request within the Ollama context budget", async () => {
    const captured: ModelRequest[] = [];
    const plannerJson = JSON.stringify({
      goal: "按顺序检查桂芬儿的普通聊天、研究能力和记忆能力",
      steps: [
        { title: "普通聊天测试", description: "检查日常互动、意图理解和表达自然度。", dependencies: [], verificationCriteria: ["能够自然回应用户意图。"], requiredCapability: "reasoning", riskLevel: "read_only" },
        { title: "研究能力测试", description: "检查来源发现、网页读取和 API 交叉核验。", dependencies: [1], verificationCriteria: ["区分实际执行与未执行的查询。"], requiredCapability: "reasoning", riskLevel: "read_only" },
        { title: "记忆能力测试", description: "检查跨轮次上下文保持和任务顺序回忆。", dependencies: [2], verificationCriteria: ["准确复述尚未完成的任务。"], requiredCapability: "reasoning", riskLevel: "read_only" }
      ]
    });
    const state = setup(async request => {
      captured.push(request);
      const plannerRequest = request.messages.some(message => message.content.includes("任务规划提案器"));
      return response(request, plannerRequest ? plannerJson : "可以，我们按这个顺序逐项检查。");
    }, undefined, false, undefined, "ollama");
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "ollama-three-step-planning-budget",
      content: "我们今天要做一个小计划：先检查桂芬儿的普通聊天，再检查她的研究能力，最后检查记忆能力。你先记住这个顺序。"
    });
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.ok(captured.length >= 2);
    for (const request of captured) {
      const fitted = fitOllamaContext({
        messages: request.messages,
        tools: request.tools,
        maxOutputTokens: request.maxOutputTokens
      });
      assert.equal(fitted.ok, true, `planning request estimated ${fitted.estimatedInputTokens}/${fitted.maxInputTokens}`);
    }
    assert.equal(result.invocation?.projectionVersion, 6);
    state.database.close();
  });

  it("preflights mandatory GitHub API input and records invalid input without executing the external reader", async () => {
    let executions = 0;
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_github_releases", description: "Read GitHub releases", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", additionalProperties: false, required: ["url"], properties: { url: { type: "string" } } },
      inputSchema: (_value: unknown): _value is { url: string } => false,
      execute: async () => { executions += 1; return { text: "must not execute" }; }
    });
    const captured: ModelRequest[] = [];
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    }, tools, false, undefined, "ollama", {
      ollamaContextWindowTokens: 16_384,
      ollamaContextSafetyMarginTokens: 384,
      ollamaMaxInputTokens: 12_288
    });
    const apiUrl = "https://api.github.com/repos/docker/compose/releases?per_page=10";
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "mandatory-api-input-preflight",
      content: "请通过 GitHub Releases API 核对这个来源：" + apiUrl
    });
    assert.equal(result.status, "completed");
    assert.equal(executions, 0, "invalid mandatory input must not reach the external executor");
    assert.equal(captured.length, 1);
    assert.equal(captured[0]!.tools, undefined, "a rejected mandatory source must not be retried by the model");
    assert.match(result.assistantMessage?.content ?? "", /研究证据未达到用户要求/);
    const rows = state.database.prepare(
      "SELECT status FROM research_tool_executions ORDER BY sequence_no"
    ).all() as Array<{ status: string }>;
    assert.deepEqual(rows, [{ status: "failed" }]);
    state.database.close();
  });

  it("keeps explicit GitHub page and API evidence usable within the Ollama budget when the page excerpt is bounded", async () => {
    const homeUrl = "https://github.com/docker/compose";
    const pageUrl = "https://github.com/docker/compose/releases";
    const apiUrl = "https://api.github.com/repos/docker/compose/releases?per_page=10";
    const longText = [
      "v5.8.1",
      "Release notes: improved compose watch reliability and fixed project lifecycle handling. " + "Additional release detail. ".repeat(12),
      "v5.8.0",
      "Release notes: added compatibility improvements and corrected configuration parsing. " + "Additional release detail. ".repeat(12)
    ].join("\n");
    const page: PublicPage = {
      requestedUrl: pageUrl, url: pageUrl, title: "Releases · docker/compose",
      contentType: "text/html", rawContentType: "text/html; charset=utf-8",
      sourceType: "html", statusCode: 200, responseBytes: Buffer.byteLength(longText, "utf8"),
      candidateCharacters: { main: longText.length, article: longText.length, document: longText.length },
      text: longText, contentCharacters: longText.length, contentTruncated: false,
      extractionMethod: "main", fetchedAt: "2026-12-26T00:00:00.000Z"
    };
    const api: GitHubPage = {
      url: apiUrl, title: "docker/compose · exact GitHub Releases API response",
      contentType: "application/vnd.github+json",
      text: JSON.stringify({
        repository: "docker/compose", record_type: "github_releases_api_collection",
        requested_api_url: apiUrl, returned_count: 10, included_count: 3,
        latest_stable_tag_within_response: "v2.40.3",
        latest_prerelease_tag_within_response: "v2.41.0-rc.1",
        entries_truncated: true,
        entries: [
          { tag_name: "v2.40.3", name: "v2.40.3", published_at: "2026-12-20T00:00:00Z", prerelease: false, draft: false, html_url: "https://github.com/docker/compose/releases/tag/v2.40.3" },
          { tag_name: "v2.41.0-rc.1", name: "v2.41.0-rc.1", published_at: "2026-12-21T00:00:00Z", prerelease: true, draft: false, html_url: "https://github.com/docker/compose/releases/tag/v2.41.0-rc.1" },
          { tag_name: "v2.40.0", name: "v2.40.0", published_at: "2026-11-20T00:00:00Z", prerelease: false, draft: true, html_url: "https://github.com/docker/compose/releases/tag/v2.40.0" }
        ]
      }),
      fetchedAt: "2026-12-26T00:00:00.000Z", sourceType: "github_api",
      apiRequests: [{ url: apiUrl, statusCode: 200, contentType: "application/json", resultKind: "array", itemCount: 10 }]
    };
    const intent = classifyResearchIntent(
      "请调查 Docker Compose 官方 GitHub 仓库当前的最新正式 Release。要求：1. 查找官方 GitHub 仓库。2. 读取官方仓库主页和 Releases 页面。3. 通过 GitHub Releases API 交叉核对。4. 给出版本号、发布日期、是否为预发布版本和官方链接。5. 如果没有找到正式 Release，明确说明，不要把 Tag 当成 Release。6. 区分实际执行过的查询和没有执行的查询，不要编造验证结果。\n" + homeUrl + "\n" + pageUrl + "\n" + apiUrl
    );
    assert.deepEqual(intent.requiredPageUrls, [homeUrl, pageUrl]);
    assert.deepEqual(intent.requiredGitHubApiUrls, [apiUrl]);
    const registry = new ExternalToolRegistry();
    for (const tool of createResearchTools(undefined, {
      readPublicPage: async url => ({ ...page, requestedUrl: url, url }),
      readGitHubResource: async url => ({ ...api, url, apiRequests: [{ ...api.apiRequests[0]!, url }] })
    })) registry.register(tool);
    const captured: ModelRequest[] = [];
    const state = setup(async request => {
      captured.push(request);
      return response(request);
    }, registry, false, undefined, "ollama", {
      ollamaContextWindowTokens: 16_384,
      ollamaContextSafetyMarginTokens: 384,
      ollamaMaxInputTokens: 12_288
    });
    // Seed a realistic conversation history so the regression covers both
    // mandatory source evidence and optional prior dialogue in the same budget.
    for (let index = 0; index < 4; index += 1) {
      const historyResult = await state.cognition.respond({
        principalId: "principal-a", conversationId: state.conversation.id,
        requestId: "bounded-github-history-" + index,
        content: "此前讨论的项目背景与进展：" + ("这是一段较长的历史上下文，用于验证研究任务不会被旧对话挤占输入预算。".repeat(12))
      });
      assert.equal(historyResult.status, "completed");
    }
    captured.length = 0;
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "bounded-github-release-research",
      content: "请调查 Docker Compose 官方 GitHub 仓库当前的最新正式 Release。要求：1. 查找官方 GitHub 仓库。2. 读取官方仓库主页和 Releases 页面。3. 通过 GitHub Releases API 交叉核对。4. 给出版本号、发布日期、是否为预发布版本和官方链接。5. 如果没有找到正式 Release，明确说明，不要把 Tag 当成 Release。6. 区分实际执行过的查询和没有执行的查询，不要编造验证结果。\n" + homeUrl + "\n" + pageUrl + "\n" + apiUrl
    });
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.equal(captured.length, 1);
    assert.equal(captured[0]!.tools, undefined,
      "all explicitly requested sources were already read by Core; no duplicate research tool schemas should reach Ollama");
    assert.ok(captured[0]!.messages.some(message =>
      message.role === "tool" && message.content.includes("v2.40.3")
    ), "the compact API evidence must preserve the stable release identity");
    assert.ok(captured[0]!.messages.some(message =>
      message.role === "tool" && message.content.includes("v5.8.1") && message.content.includes("Release notes")
    ), "the Releases page must contribute a bounded excerpt from its actual release body");
    const fitted = fitOllamaContext({
      messages: captured[0]!.messages,
      tools: captured[0]!.tools,
      maxOutputTokens: captured[0]!.maxOutputTokens,
      contextWindowTokens: 16_384,
      safetyMarginTokens: 384,
      maxInputTokens: 12_288
    });
    assert.equal(captured[0]!.maxOutputTokens, 4_096);
    assert.equal(fitted.ok, true, `estimated ${fitted.estimatedInputTokens}/${fitted.maxInputTokens}; messages=${JSON.stringify(captured[0]!.messages.map(message => ({ role: message.role, chars: message.content.length, priority: message.contextPriority, preview: message.content.slice(0, 36) })))}; tools=${JSON.stringify(captured[0]!.tools ?? []).length}`);
    const audit = state.database.prepare(
      "SELECT public_page_count, public_page_source_hashes_json FROM model_request_audits WHERE request_id = ?"
    ).get(result.invocation!.id) as { public_page_count: number; public_page_source_hashes_json: string };
    assert.equal(audit.public_page_count, 2);
    const sourceHashes = JSON.parse(audit.public_page_source_hashes_json) as Array<{ deliveredHashVerified: boolean | null }>;
    assert.ok(sourceHashes.length >= 2 && sourceHashes.every(source => source.deliveredHashVerified === true),
      "the compact excerpts must retain verifiable delivery hashes in the model-request audit");
    assert.match(result.assistantMessage?.content ?? "", /有限摘录/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /研究证据未达到用户要求/);
    state.database.close();
  });

  it("schedules reflection only after a completed dialogue response without affecting delivery", async () => {
    let scheduled = 0;
    const reflection = {
      onTurnCompleted: (principalId: string, conversationId: string) => {
        assert.equal(principalId, "principal-a");
        assert.equal(conversationId, state.conversation.id);
        scheduled += 1;
      }
    } as unknown as MemoryReflectionService;
    const state = setup(async request => response(request), undefined, false, reflection);
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "reflection-hook", content: "你好"
    });
    assert.equal(result.status, "completed");
    assert.equal(scheduled, 1);
    state.database.close();
  });

  it("executes only an accepted public-read plan step and persists its research evidence before verification", async () => {
    const proposed = JSON.stringify({
      goal: "核验公开项目资料",
      steps: [
        { title: "读取官方资料", description: "读取指定的公开网页", dependencies: [], verificationCriteria: ["实际读取到页面正文"], requiredCapability: "public_read", riskLevel: "read_only", toolIntent: { toolId: "read_public_page", arguments: { url: "https://example.com" } } },
        { title: "分析结果", description: "基于已读取资料总结", dependencies: [1], verificationCriteria: ["分析结论有来源依据"], requiredCapability: "reasoning", riskLevel: "read_only" }
      ]
    });
    let calls = 0;
    let toolExecutions = 0;
    const tools = createReadOnlyTools(() => { toolExecutions += 1; });
    const state = setup(async request => {
      calls += 1;
      return calls === 1 ? { ...response(request), text: proposed } : response(request);
    }, tools);

    await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-plan-create", content: "帮我制定公开资料核验计划"
    });
    const plans = new TaskPlanRepository(state.database);
    let plan = plans.listPlans("principal-a")[0]!;
    assert.equal(plan.status, "proposed");

    await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-before-accept", content: "执行下一步"
    });
    assert.equal(toolExecutions, 0, "proposed plans cannot execute tools");

    await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-accept", content: "我接受这个计划"
    });
    plan = plans.getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(plan.status, "active");
    assert.equal(plan.steps[0]?.status, "ready");

    const executed = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-run", content: "执行下一步"
    });
    assert.equal(executed.status, "completed");
    assert.equal(toolExecutions, 1);
    plan = plans.getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(plan.steps[0]?.status, "awaiting_verification");
    assert.equal(plan.steps[0]?.evidenceRefs[0]?.startsWith("research_execution:"), true);
    const failed = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-fail", content: "确认第一步验收未通过"
    });
    assert.equal(failed.status, "completed");
    plan = plans.getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(plan.status, "blocked");
    assert.equal(plan.steps[0]?.status, "blocked");

    await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-reopen", content: "重新执行第一步"
    });
    assert.equal(toolExecutions, 2, "explicit retry both reopens and executes the read-only step");
    plan = plans.getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(plan.steps[0]?.status, "awaiting_verification");
    const execution = state.database.prepare(
      "SELECT status, task_plan_step_id FROM research_tool_executions WHERE task_plan_step_id = ? ORDER BY started_at DESC LIMIT 1"
    ).get(plan.steps[0]!.id) as { status: string; task_plan_step_id: string };
    assert.equal(execution.status, "succeeded");
    assert.equal(execution.task_plan_step_id, plan.steps[0]!.id);

    await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "p3-exec-verify", content: "确认第一步验收通过"
    });
    plan = plans.getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(plan.steps[0]?.status, "completed");
    assert.equal(plan.steps[1]?.status, "ready");
    state.database.close();
  });

  it("recovers completed tool evidence for review and blocks indeterminate executions without retry", async () => {
    const tools = createReadOnlyTools();
    const state = setup(async request => response(request), tools);
    const invocation = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "recovery-seed-invocation", content: "你好"
    });
    const plans = new TaskPlanRepository(state.database);
    const executions = new ResearchExecutionRepository(state.database);
    const firstTurn = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "recovery-plan-source-1", "恢复成功执行记录"
    ).turn;
    const steps = [
      { stepNo: 1, title: "读取资料", description: "读取公开资料", dependencies: [], verificationCriteria: ["正文存在"], requiredCapability: "public_read" as const, riskLevel: "read_only" as const, toolIntent: { toolId: "read_public_page", arguments: { url: "https://example.com" } } },
      { stepNo: 2, title: "分析资料", description: "分析已读取内容", dependencies: [1], verificationCriteria: ["结论可追溯"], requiredCapability: "reasoning" as const, riskLevel: "read_only" as const }
    ];
    const firstPlan = plans.createProposedPlan({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: firstTurn.id, goal: "恢复成功执行", steps,
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    });
    const accepted = plans.acceptPlan("principal-a", firstPlan.id, firstPlan.planSha256,
      "ACCEPT PLAN " + firstPlan.id, "principal-a");
    plans.startStep("principal-a", firstPlan.id, accepted.steps[0]!.id, "principal-a");
    const successfulExecutionId = executions.begin(
      invocation.invocation!.id, 0, "read_public_page", { url: "https://example.com" }, accepted.steps[0]!.id
    );
    const toolResult = await tools.execute(
      "read_public_page", { url: "https://example.com" },
      { requestId: invocation.invocation!.id, signal: new AbortController().signal }, 0
    );
    executions.complete(successfulExecutionId, toolResult, false);
    plans.recoverInterruptedExecutions();
    let recovered = plans.getPlan("principal-a", firstPlan.id)!;
    assert.equal(recovered.steps[0]?.status, "awaiting_verification");
    assert.deepEqual(recovered.steps[0]?.evidenceRefs, ["research_execution:" + successfulExecutionId]);

    const secondTurn = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "recovery-plan-source-2", "恢复不确定执行记录"
    ).turn;
    const secondPlan = plans.createProposedPlan({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: secondTurn.id, goal: "恢复不确定执行", steps,
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    });
    const secondAccepted = plans.acceptPlan("principal-a", secondPlan.id, secondPlan.planSha256,
      "ACCEPT PLAN " + secondPlan.id, "principal-a");
    plans.startStep("principal-a", secondPlan.id, secondAccepted.steps[0]!.id, "principal-a");
    executions.begin(
      invocation.invocation!.id, 1, "read_public_page", { url: "https://example.com" }, secondAccepted.steps[0]!.id
    );
    executions.recoverPending();
    plans.recoverInterruptedExecutions();
    recovered = plans.getPlan("principal-a", secondPlan.id)!;
    assert.equal(recovered.status, "blocked");
    assert.equal(recovered.steps[0]?.status, "blocked");
    assert.match(recovered.steps[0]?.resultSummary ?? "", /避免重复执行/);
    state.database.close();
  });

  it("creates an explicit proposed task plan, injects it into the answer, and accounts for planning usage", async () => {
    const proposed = JSON.stringify({
      goal: "完成项目升级",
      steps: [
        { title: "审查现状", description: "核对当前实现", dependencies: [], verificationCriteria: ["审查记录存在"], requiredCapability: "reasoning", riskLevel: "read_only" },
        { title: "验证方案", description: "核对关键技术方案", dependencies: [1], verificationCriteria: ["验证证据存在"], requiredCapability: "public_read", riskLevel: "read_only", toolIntent: { toolId: "read_public_page", arguments: { url: "https://example.com" } } }
      ]
    });
    let calls = 0;
    const state = setup(async request => {
      calls += 1;
      return calls === 1 ? { ...response(request), text: proposed } : {
        ...response(request), text: "计划已经保存为待确认状态，没有自动执行任何步骤。"
      };
    }, createReadOnlyTools());
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "explicit-plan-request",
      content: "帮我制定一个项目升级计划"
    });
    assert.equal(result.status, "completed");
    assert.equal(calls, 2, "one bounded planning call plus the ordinary answer call");
    const plans = new TaskPlanRepository(state.database).listPlans("principal-a");
    assert.equal(plans.length, 1);
    assert.equal(plans[0]?.status, "proposed");
    assert.equal(plans[0]?.steps.length, 2);
    assert.equal(result.invocation?.usage.totalTokens, 54, "planner usage is included with the answer usage");
    assert.match(result.assistantMessage?.content ?? "", /待确认/);

    const accepted = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "accept-plan-request", content: "我接受这个计划"
    });
    assert.equal(accepted.status, "completed");
    let currentPlan = new TaskPlanRepository(state.database).getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(currentPlan.status, "active");
    assert.equal(currentPlan.steps[0]?.status, "ready");

    const reported = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "report-step-request", content: "第一步完成了"
    });
    assert.equal(reported.status, "completed");
    currentPlan = new TaskPlanRepository(state.database).getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(currentPlan.steps[0]?.status, "awaiting_verification");
    assert.equal(currentPlan.steps[0]?.evidenceRefs[0]?.startsWith("dialogue_turn:"), true);

    const verified = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "verify-step-request", content: "确认第一步验收通过"
    });
    assert.equal(verified.status, "completed");
    currentPlan = new TaskPlanRepository(state.database).getCurrentPlan("principal-a", state.conversation.id)!;
    assert.equal(currentPlan.steps[0]?.status, "completed");
    assert.equal(currentPlan.steps[1]?.status, "ready");
    assert.equal(calls, 5);
    state.database.close();
  });


  it("answers explicit page provenance audits from Core execution records without model interpretation", async () => {
    const tools = new ExternalToolRegistry();
    const requestedUrl = "https://docs.example.test/release-notes/";
    const finalUrl = "https://github.com/example/project/releases";
    tools.register({
      id: "read_public_page",
      description: "Read a public page with HTTP provenance",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        requestedUrl: input.url,
        redirects: [{ statusCode: 301, from: requestedUrl, to: finalUrl }],
        url: finalUrl,
        statusCode: 200,
        contentCharacters: 20,
        contentTruncated: false,
        excerptTruncated: false,
        text: "Verified release body.",
        sourceEvidence: [{ url: finalUrl, role: "primary-page" }]
      })
    });
    const state = setup(async request => response(request), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "deterministic-page-provenance",
      content: "我请只读取 " + requestedUrl + " 的网页正文，不要搜索。请明确报告最初请求地址、是否发生 HTTP 重定向、每一跳的状态码和目标地址、最终实际响应地址、正文和 sourceEvidence 实际属于哪个 URL。"
    });
    assert.equal(result.status, "completed");
    assert.equal(state.getCalls(), 0, "a structured provenance audit must not depend on model interpretation");
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /最初请求地址/);
    assert.match(answer, /HTTP 301/);
    assert.match(answer, /HTTP 200/);
    assert.match(answer, /sourceEvidence/);
    assert.match(answer, /正文最终响应地址与 sourceEvidence URL：一致/);
    assert.doesNotMatch(answer, /工具不返回|免费通道|无法获取重定向/);
    const executions = state.database.prepare(
      "SELECT tool_id, status FROM research_tool_executions ORDER BY sequence_no"
    ).all() as Array<{ tool_id: string; status: string }>;
    assert.deepEqual(executions, [{ tool_id: "read_public_page", status: "succeeded" }]);
    state.database.close();
  });


  it("refuses to accept a message or call the model without an active identity", async () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const dialogue = new DialogueService(database);
    dialogue.provisionPrincipal("principal-a");
    const conversation = dialogue.createConversation("principal-a");
    let calls = 0;
    const provider: ModelProvider = {
      providerId: "fake",
      generate: async request => { calls += 1; return response(request); },
      stream: async function* (): AsyncIterable<ModelStreamEvent> {}
    };
    const cognition = new CognitionService(database, new ModelService(provider, config));

    await assert.rejects(
      cognition.respond({
        principalId: "principal-a", conversationId: conversation.id,
        requestId: "no-identity-1", content: "你好"
      }),
      /COGNITION_ACTIVE_IDENTITY_REQUIRED/
    );
    assert.equal(calls, 0);
    assert.equal(dialogue.getHistory("principal-a", conversation.id).length, 0);
    database.close();
  });

  it("completes one turn, records usage and replays without a second model call", async () => {
    const state = setup(async request => response(request));
    const input = {
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "turn-success-1", content: "你好，桂芬儿"
    };

    const first = await state.cognition.respond(input);
    const replay = await state.cognition.respond(input);

    assert.equal(first.status, "completed");
    assert.equal(first.assistantMessage?.content, "你好，我是桂芬儿。");
    assert.equal(first.invocation?.usage.totalTokens, 27);
    assert.equal(first.invocation?.identityVersion, 1);
    assert.equal(replay.status, "completed");
    assert.equal(replay.duplicate, true);
    assert.equal(replay.assistantMessage?.id, first.assistantMessage?.id);
    assert.equal(state.getCalls(), 1);
    state.database.close();
  });

  it("keeps the same authoritative identity projection when the model provider changes", async () => {
    let firstRequest: ModelRequest | null = null;
    const state = setup(async request => {
      firstRequest = request;
      return response(request);
    });
    const first = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "identity-provider-a", content: "第一家模型"
    });
    assert.equal(first.status, "completed");
    assert.ok(firstRequest);

    let secondRequest: ModelRequest | null = null;
    const alternateProvider: ModelProvider = {
      providerId: "alternate-provider",
      generate: async request => {
        secondRequest = request;
        return response(request);
      },
      stream: async function* (): AsyncIterable<ModelStreamEvent> {}
    };
    const alternateModel = new ModelService(alternateProvider, config);
    const audits = new ModelRequestAuditRepository(state.database);
    alternateModel.setRequestAuditFactory((request, providerId) => audits.begin(request, providerId));
    const alternateConversation = state.dialogue.createConversation("principal-a");
    const alternateCognition = new CognitionService(state.database, alternateModel);
    const second = await alternateCognition.respond({
      principalId: "principal-a", conversationId: alternateConversation.id,
      requestId: "identity-provider-b", content: "第二家模型"
    });
    assert.equal(second.status, "completed");
    assert.ok(secondRequest);

    const identitySystemPrompt = (request: ModelRequest) =>
      request.messages.filter(message => message.role === "system")[1]?.content;
    assert.equal(identitySystemPrompt(firstRequest!), identitySystemPrompt(secondRequest!));
    assert.match(identitySystemPrompt(secondRequest!) ?? "", /桂芬儿/);
    assert.equal(first.invocation?.identityVersion, second.invocation?.identityVersion);
    assert.equal(first.invocation?.identityContentHash, second.invocation?.identityContentHash);
    state.database.close();
  });

  it("claims a concurrent duplicate request only once", async () => {
    const state = setup(async request => {
      await Promise.resolve();
      return response(request);
    });
    const input = {
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "turn-concurrent-1", content: "同一条请求"
    };

    const [first, second] = await Promise.all([
      state.cognition.respond(input),
      state.cognition.respond(input)
    ]);

    assert.equal(state.getCalls(), 1);
    assert.ok([first.status, second.status].includes("completed"));
    assert.ok([first.status, second.status].includes("processing") ||
      [first.status, second.status].includes("completed"));
    state.database.close();
  });

  it("keeps uncertain provider outcomes indeterminate and never retries on replay", async () => {
    const state = setup(async () => {
      throw new ModelProviderError("timeout", "simulated timeout");
    });
    const input = {
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "turn-timeout-1", content: "这次可能超时"
    };

    const first = await state.cognition.respond(input);
    const replay = await state.cognition.respond(input);

    assert.equal(first.status, "indeterminate");
    assert.equal(replay.status, "indeterminate");
    assert.equal(replay.duplicate, true);
    assert.equal(state.getCalls(), 1);
    state.database.close();
  });


  it("queues a later turn behind an earlier in-flight turn", async () => {
    let releaseFirst: (() => void) | undefined;
    let providerCalls = 0;
    const state = setup(async request => {
      providerCalls += 1;
      if (providerCalls === 1) {
        await new Promise<void>(resolve => { releaseFirst = resolve; });
      }
      return response(request);
    });
    const firstInput = {
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "ordered-turn-1", content: "第一条"
    };
    const secondInput = {
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "ordered-turn-2", content: "第二条"
    };

    const firstPromise = state.cognition.respond(firstInput);
    await Promise.resolve();
    const secondPromise = state.cognition.respond(secondInput);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(providerCalls, 1, "the later turn waits for the first provider call");
    releaseFirst?.();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    assert.equal(first.status, "completed");
    assert.equal(second.status, "completed");
    assert.equal(providerCalls, 2);
    state.database.close();
  });


  it("marks an oversized provider completion indeterminate rather than retrying", async () => {
    const state = setup(async request => ({
      ...response(request),
      text: "答".repeat(32_001)
    }));
    const input = {
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "turn-invalid-response-1", content: "请回答"
    };

    const first = await state.cognition.respond(input);
    const replay = await state.cognition.respond(input);
    assert.equal(first.status, "indeterminate");
    assert.equal(first.invocation?.errorKind, "response_invalid");
    assert.equal(replay.status, "indeterminate");
    assert.equal(state.getCalls(), 1);
    state.database.close();
  });

  it("stores a safe specific diagnostic code for malformed provider JSON", async () => {
    const state = setup(async () => {
      throw new ModelProviderError("response_invalid", "Model provider returned invalid JSON");
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "turn-invalid-provider-json-diagnostic",
      content: "请回答"
    });

    assert.equal(result.status, "indeterminate");
    assert.equal(result.invocation?.errorKind, "response_invalid");
    assert.equal(result.invocation?.errorCode, "MODEL_RESPONSE_INVALID_JSON");
    assert.equal(state.getCalls(), 1);
    state.database.close();
  });

  it("rejects a current message larger than the context budget before creating an invocation", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "turn-too-large-1", content: "字".repeat(16_001)
    });

    assert.equal(result.status, "failed");
    assert.equal(result.invocation, null);
    assert.equal(state.getCalls(), 0);
    state.database.close();
  });

  it("keeps the fixed safety and identity messages as a stable prefix across turns", async () => {
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      return response(request);
    });

    const first = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "stable-prefix-turn-1",
      content: "第一轮问题"
    });
    const second = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "stable-prefix-turn-2",
      content: "第二轮问题"
    });

    assert.equal(first.status, "completed");
    assert.equal(second.status, "completed");
    assert.equal(requests.length, 2);

    const stablePrefix = (request: ModelRequest) => request.messages.slice(0, 2);
    assert.deepEqual(stablePrefix(requests[1]!), stablePrefix(requests[0]!));
    assert.equal(first.invocation?.identityVersion, second.invocation?.identityVersion);
    assert.equal(first.invocation?.identityContentHash, second.invocation?.identityContentHash);
    assert.equal(first.invocation?.projectionVersion, second.invocation?.projectionVersion);
    assert.equal(first.invocation?.projectionHash, second.invocation?.projectionHash);

    assert.equal(requests[0]?.messages[0]?.role, "system");
    assert.equal(requests[1]?.messages[1]?.role, "system");
    assert.equal(requests[1]?.messages.at(-1)?.content, "第二轮问题");
    assert.ok(requests[1]!.messages.some(message =>
      message.role === "assistant" && message.content === "你好，我是桂芬儿。"
    ));
    assert.match(requests[0]!.messages[0]!.content, /按当前会话消息的历史顺序.*最早的 N 条 assistant 消息/);
    state.database.close();
  });
  it("drains multiple orphaned accepted turns in FIFO order before the new turn", async () => {
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      return { ...response(request), text: "回复：" + request.messages.at(-1)?.content };
    });
    const first = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "orphaned-accepted-1", "第一条遗留消息"
    );
    const second = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "orphaned-accepted-2", "第二条遗留消息"
    );
    const third = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "new-after-orphans", "当前新消息"
    );

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "new-after-orphans",
      content: "当前新消息"
    });

    assert.equal(result.status, "completed");
    assert.equal(state.getCalls(), 3);
    assert.equal(state.dialogue.getTurn("principal-a", first.turn.id)?.status, "completed");
    assert.equal(state.dialogue.getTurn("principal-a", second.turn.id)?.status, "completed");
    assert.equal(state.dialogue.getTurn("principal-a", third.turn.id)?.status, "completed");
    assert.deepEqual(
      requests.map(request => request.messages.at(-1)?.content),
      ["第一条遗留消息", "第二条遗留消息", "当前新消息"]
    );
    state.database.close();
  });

  it("resumes an accepted turn after a Core restart using the same request identity", async () => {
    const state = setup(async request => response(request));
    const input = {
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "accepted-before-claim-1",
      content: "在模型调用前重启的请求"
    };

    const accepted = state.dialogue.acceptUserMessage(
      input.principalId, input.conversationId, input.requestId, input.content
    );
    assert.equal(accepted.turn.status, "accepted");

    // Close and reopen SQLite to model a real Core process restart. The accepted
    // user message is durable, while no model invocation was claimed before shutdown.
    state.database.close();
    const reopenedDatabase = openDatabase(state.databasePath);
    const restartedCognition = new CognitionService(reopenedDatabase, state.model);
    const resumed = await restartedCognition.respond(input);
    const replay = await restartedCognition.respond(input);

    assert.equal(resumed.status, "completed");
    assert.equal(resumed.turn.id, accepted.turn.id);
    assert.equal(replay.status, "completed");
    assert.equal(replay.duplicate, true);
    assert.equal(state.getCalls(), 1);
    reopenedDatabase.close();
  });


  it("executes generic bounded model tool calls and returns untrusted tool messages", async () => {
    const tools = new ExternalToolRegistry();
    let executions = 0;
    tools.register({
      id: "public_data_lookup",
      description: "Read a bounded public data record",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      inputSchema: (value): value is Record<string, never> =>
        typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0,
      execute: async () => {
        executions += 1;
        return { status: "ready" };
      }
    });
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      if (requests.length === 1) {
        return {
          ...response(request),
          text: "",
          toolCalls: [{
            id: "call_public_data_1",
            name: "public_data_lookup",
            arguments: "{}"
          }]
        };
      }
      return { ...response(request), text: "公开资料读取成功。" };
    }, tools);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "tool-loop-turn-1",
      content: "请读取一份公开资料"
    });

    assert.equal(result.status, "completed");
    assert.equal(state.getCalls(), 2);
    assert.equal(executions, 1);
    assert.equal(requests[0]?.tools?.[0]?.function.name, "public_data_lookup");
    assert.equal(requests[0]?.webSearch, undefined);
    assert.equal(requests[1]?.messages.at(-2)?.role, "assistant");
    assert.equal(requests[1]?.messages.at(-1)?.role, "tool");
    assert.equal(requests[1]?.messages.at(-1)?.toolCallId, "call_public_data_1");
    assert.equal(result.assistantMessage?.content, "公开资料读取成功。");
    assert.equal(result.invocation?.usage.totalTokens, 54);
    state.database.close();
  });

  it("performs an explicit weather lookup before asking the model to answer", async () => {
    const tools = new ExternalToolRegistry();
    let executions = 0;
    tools.register({
      id: "weather_lookup",
      description: "Read weather for an explicit location",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: {
        type: "object",
        properties: { location: { type: "string" } },
        required: ["location"],
        additionalProperties: false
      },
      inputSchema: (value): value is { location: string } =>
        typeof value === "object" && value !== null && !Array.isArray(value) &&
        "location" in value && typeof value.location === "string",
      execute: async input => {
        executions += 1;
        return {
          location: { name: input.location },
          current: { temperature: -1, condition: "小雪" },
          source: "Open-Meteo"
        };
      }
    });
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      return { ...response(request), text: "郑州当前约 -1℃，有小雪。" };
    }, tools);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "weather-deterministic-turn-1",
      content: "今天郑州天气如何？"
    });

    assert.equal(result.status, "completed");
    assert.equal(state.getCalls(), 1);
    assert.equal(executions, 1);
    assert.equal(requests[0]?.tools, undefined);
    assert.ok(requests[0]?.messages.some(message =>
      message.role === "system" && message.content.includes("不得用模型记忆补写温度")
    ));
    assert.equal(requests[0]?.messages.at(-2)?.role, "assistant");
    assert.equal(requests[0]?.messages.at(-2)?.toolCalls?.[0]?.name, "weather_lookup");
    assert.equal(JSON.parse(requests[0]?.messages.at(-2)?.toolCalls?.[0]?.arguments ?? "{}").location, "郑州");
    assert.equal(requests[0]?.messages.at(-1)?.role, "tool");
    assert.match(requests[0]?.messages.at(-1)?.content ?? "", /Open-Meteo/);
    assert.equal(result.assistantMessage?.content, "郑州当前约 -1℃，有小雪。");

    const second = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "weather-deterministic-turn-2",
      content: "郑州今天天气如何？"
    });
    assert.equal(second.status, "completed");
    assert.equal(executions, 2);
    assert.equal(JSON.parse(requests[1]?.messages.at(-2)?.toolCalls?.[0]?.arguments ?? "{}").location, "郑州");

    const third = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "weather-deterministic-turn-3",
      content: "帮我查一下郑州天气"
    });
    assert.equal(third.status, "completed");
    assert.equal(executions, 3);
    assert.equal(JSON.parse(requests[2]?.messages.at(-2)?.toolCalls?.[0]?.arguments ?? "{}").location, "郑州");

    const fourth = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "weather-deterministic-turn-4",
      content: "那明天呢？"
    });
    assert.equal(fourth.status, "completed");
    assert.equal(executions, 4);
    assert.equal(JSON.parse(requests[3]?.messages.at(-2)?.toolCalls?.[0]?.arguments ?? "{}").location, "郑州");
    state.database.close();
  });

  it("asks for a location instead of guessing when a weather request has no explicit place", async () => {
    const tools = new ExternalToolRegistry();
    let executions = 0;
    tools.register({
      id: "weather_lookup",
      description: "Read weather for an explicit location",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: {
        type: "object",
        properties: { location: { type: "string" } },
        required: ["location"],
        additionalProperties: false
      },
      inputSchema: (value): value is { location: string } =>
        typeof value === "object" && value !== null && "location" in value &&
        typeof value.location === "string",
      execute: async () => {
        executions += 1;
        return { source: "Open-Meteo" };
      }
    });
    const capturedRequests: ModelRequest[] = [];
    const state = setup(async request => {
      capturedRequests.push(request);
      return { ...response(request), text: "你想查询哪个城市的天气？" };
    }, tools);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "weather-location-required-turn-1",
      content: "今天天气如何？"
    });

    assert.equal(result.status, "completed");
    assert.equal(executions, 0);
    assert.equal(capturedRequests[0]?.tools, undefined);
    assert.ok(capturedRequests[0]?.messages.some(message =>
      message.role === "system" && message.content.includes("不要猜测用户位置")
    ));
    assert.equal(result.assistantMessage?.content, "你想查询哪个城市的天气？");

    const second = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "weather-location-required-turn-2",
      content: "今天的天气如何？"
    });
    assert.equal(second.status, "completed");
    assert.equal(executions, 0);
    assert.ok(capturedRequests[1]?.messages.some(message =>
      message.role === "system" && message.content.includes("不要猜测用户位置")
    ));
    state.database.close();
  });


  it("uses provider-native web search for non-weather current questions and retains citations", async () => {
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      return {
        ...response(request),
        text: "我查到了最新资料。",
        citations: [{ url: "https://example.com/latest", title: "Latest source", startIndex: 0, endIndex: 8 }],
        researchSources: [{
          url: "https://example.com/latest",
          title: "Latest source",
          sourceType: "search",
          snippet: "这是供应商返回的搜索摘要。",
          siteName: "Example",
          publishedAt: "2026-12-18"
        }]
      };
    }, undefined, true);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "native-search-turn-1",
      content: "帮我查一下最近的科技新闻。"
    });

    assert.equal(requests[0]?.webSearch, true);
    assert.equal(requests[0]?.tools, undefined);
    const safetyPolicy = requests[0]?.messages[0]?.content ?? "";
    const researchPolicy = requests[0]?.messages.find(message =>
      message.role === "system" && message.content.includes("研究专用证据规则")
    )?.content ?? "";
    assert.match(researchPolicy, /搜索结果标题和摘要只能用于发现线索/);
    assert.match(researchPolicy, /产品发布日期、事件发生日期、媒体报道日期和网页更新时间/);
    assert.match(researchPolicy, /证据不足时明确标注“未核实”/);
    assert.match(researchPolicy, /没有可用来源时，坦诚说明无法核实/);
    assert.match(safetyPolicy, /当前待生成回复不属于历史/);
    assert.match(safetyPolicy, /必须从实际提供的历史 assistant 消息中逐字摘录/);
    assert.match(researchPolicy, /未采信来源和明确排除的来源不得出现在参考来源列表中/);
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /参考来源/);
    assert.match(result.assistantMessage?.content ?? "", /https:\/\/example\.com\/latest/);
    state.database.close();
  });



  it("adds a deterministic warning when a recent OpenAI release list lacks the official release index", async () => {
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return {
        ...response(request),
        text: "OpenAI 最近发布的产品包括 GPT 系列。",
        citations: [{ url: "https://openai.com/index/introducing-gpt-model/", title: "Model announcement" }],
        researchSources: [{
          url: "https://openai.com/index/introducing-gpt-model/",
          title: "Model announcement",
          sourceType: "page",
          snippet: null,
          siteName: "OpenAI",
          publishedAt: "2026-12-18"
        }]
      };
    }, undefined, true);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "openai-release-index-gate-turn",
      content: "请联网搜索 OpenAI 最近发布的三条产品消息。"
    });

    assert.equal(captured?.webSearch, true);
    const policyMessage = captured?.messages.find(message =>
      message.role === "system" && message.content.includes("官方发布目录")
    );
    assert.ok(policyMessage);
    assert.match(policyMessage.content, /openai.com\/news\/product-releases/);
    assert.match(result.assistantMessage?.content ?? "", /官方时间线检查：未通过/);
    assert.match(result.assistantMessage?.content ?? "", /排序尚未得到官方时间线确认/);
    state.database.close();
  });

  it("does not send private or local URLs to provider-managed web reading", async () => {
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return response(request);
    }, undefined, true);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "blocked-private-url-turn",
      content: "请读取这个地址：https://192.168.0.2/admin"
    });

    assert.equal(captured?.webSearch, undefined);
    assert.equal(result.status, "completed");
    state.database.close();
  });



  it("executes five explicitly required sources before model generation", async () => {
    const tools = new ExternalToolRegistry();
    const readUrls: string[] = [];
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        readUrls.push(input.url);
        return {
          url: input.url, title: "Page", sourceType: "text",
          contentType: "text/plain", contentCharacters: 50, sourceEvidence: [{ url: input.url, extractedCharacters: 50, extractedSha256: "a".repeat(64) }], text: "Actual required page body."
        };
      }
    });
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return response(request);
    }, tools);
    const urls = [
      "https://example.com/one",
      "https://example.com/two",
      "https://example.com/three",
      "https://example.com/four",
      "https://example.com/five"
    ];
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-five-required-sources",
      content: "请读取这些官方页面正文，不要搜索：" + urls.join(" ")
    });
    assert.equal(result.status, "completed");
    assert.deepEqual(readUrls, urls);
    assert.equal(captured?.messages.filter(message => message.role === "tool").length, 5,
      "all five required source results must enter the model request");
    const rows = state.database.prepare(
      "SELECT sequence_no, tool_id, status FROM research_tool_executions ORDER BY sequence_no"
    ).all() as Array<{ sequence_no: number; tool_id: string; status: string }>;
    assert.deepEqual(rows, urls.map((_, index) => ({
      sequence_no: index, tool_id: "read_public_page", status: "succeeded"
    })));
    const answer = result.assistantMessage?.content ?? "";
    assert.doesNotMatch(answer, /https:\/\/example\.com\/five/);
    assert.doesNotMatch(answer, /参考来源/);
    state.database.close();
  });

  it("rejects more than eight explicitly required sources atomically without partial reads", async () => {
    const tools = new ExternalToolRegistry();
    let pageReads = 0;
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        return { url: input.url, contentCharacters: 24, sourceEvidence: [{ url: input.url, extractedCharacters: 24, extractedSha256: "a".repeat(64) }], text: "Public page body." };
      }
    });
    const state = setup(async request => response(request), tools);
    const urls = Array.from({ length: 9 }, (_, index) => "https://example.com/over-limit-" + (index + 1));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-nine-required-sources",
      content: "请读取这些官方页面正文，不要搜索：" + urls.join(" ")
    });
    assert.equal(result.status, "completed");
    assert.equal(pageReads, 0, "over-limit mandatory source batches must not be partially executed");
    assert.match(result.assistantMessage?.content ?? "", /必需来源数量超过 Core 单轮上限（8 次）/);
    const rows = state.database.prepare("SELECT COUNT(*) AS count FROM research_tool_executions").get() as { count: number };
    assert.equal(rows.count, 0);
    state.database.close();
  });

  it("safely retries final synthesis when a stale tool call appears after the three-round limit", async () => {
    const tools = new ExternalToolRegistry();
    let pageReads = 0;
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        return { url: input.url, title: "Page", contentCharacters: 32, sourceEvidence: [{ url: input.url, extractedCharacters: 32, extractedSha256: "a".repeat(64) }], text: "Verified public page body." };
      }
    });

    const requests: ModelRequest[] = [];
    let modelCalls = 0;
    const state = setup(async request => {
      requests.push(request);
      modelCalls += 1;
      if (modelCalls <= 3) {
        return {
          ...response(request),
          text: "",
          toolCalls: [{
            id: "round-tool-" + modelCalls,
            name: "read_public_page",
            arguments: JSON.stringify({ url: "https://example.com/round-" + modelCalls })
          }]
        };
      }
      if (modelCalls === 4) {
        return {
          ...response(request),
          text: "",
          toolCalls: [{
            id: "stale-final-tool",
            name: "read_public_page",
            arguments: JSON.stringify({ url: "https://example.com/must-not-execute" })
          }]
        };
      }
      return { ...response(request), text: "最终回答仅依据已经读取的网页正文。" };
    }, tools);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-round-limit-finalization",
      content: "请读取这个网址，不要搜索：https://example.com/initial"
    });

    assert.equal(result.status, "completed");
    assert.equal(modelCalls, 5, "one bounded synthesis retry follows the stale final tool call");
    assert.equal(pageReads, 4, "the stale final tool call must never execute");
    assert.ok(requests.slice(0, 3).every(request => request.tools?.length === 1));
    assert.equal(requests[3]?.tools, undefined);
    assert.equal(requests[3]?.allowUnexposedToolCalls, true);
    assert.equal(requests[4]?.tools, undefined);
    assert.equal(requests[4]?.allowUnexposedToolCalls, true);
    assert.match(result.assistantMessage?.content ?? "", /最终回答仅依据已经读取的网页正文/);
    assert.match(result.assistantMessage?.content ?? "", /这轮研究达到交互轮次上限/);
    state.database.close();
  });

  it("never executes model tool calls after eight mandatory reads and still completes with an evidence-bounded answer", async () => {
    const tools = new ExternalToolRegistry();
    let pageReads = 0;
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        return {
          url: input.url, title: "Page", contentCharacters: 50,
          sourceEvidence: [{ url: input.url, extractedCharacters: 50, extractedSha256: "a".repeat(64) }],
          text: "Actual page body returned by the test reader."
        };
      }
    });

    let modelCalls = 0;
    const state = setup(async request => {
      modelCalls += 1;
      assert.equal(request.tools, undefined, "no tool definitions may be exposed after the eight-call budget is spent");
      assert.equal(request.allowUnexposedToolCalls, true, "stale DSML may be parsed only so Cognition can discard it without execution");
      return {
        ...response(request),
        text: "",
        toolCalls: [{
          id: "stale-tool-call-" + modelCalls,
          name: "read_public_page",
          arguments: JSON.stringify({ url: "https://example.com/not-authorized-by-budget" })
        }]
      };
    }, tools);

    const urls = [
      "https://example.com/one",
      "https://example.com/two",
      "https://example.com/three",
      "https://example.com/four",
      "https://example.com/five",
      "https://example.com/six",
      "https://example.com/seven",
      "https://example.com/eight"
    ];
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-budget-exhausted-tool-call",
      content: "请读取这些官方页面，不要搜索：" + urls.join(" ")
    });

    assert.equal(result.status, "completed");
    assert.equal(pageReads, 8, "only the eight explicitly required reads may execute");
    assert.equal(modelCalls, 5, "three bounded tool rounds, one final attempt, and one bounded synthesis retry");
    const executions = state.database.prepare(
      "SELECT COUNT(*) AS count FROM research_tool_executions"
    ).get() as { count: number };
    assert.equal(executions.count, 8, "stale model calls must not create additional research executions");
    assert.match(result.assistantMessage?.content ?? "", /本轮可用的研究调用额度已用完/);
    assert.match(result.assistantMessage?.content ?? "", /我成功读取了网页.*没有拿到逐条引用标记|本轮可用的研究调用额度已用完/);
    state.database.close();
  });

  it("deterministically searches when the user asks to research a project", async () => {
    const tools = new ExternalToolRegistry();
    let searchQuery = "";
    let pageReads = 0;
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async input => {
        searchQuery = input.query;
        return { results: [{ title: "Official Releases", url: "https://github.com/searxng/searxng/releases" }] };
      }
    });
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        return { url: input.url, title: "Official Releases", contentCharacters: 80, sourceEvidence: [{ url: input.url, extractedCharacters: 80, extractedSha256: "a".repeat(64) }], text: "There are no formal releases." };
      }
    });
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      return { ...response(request), text: "官方页面没有正式 Release。来源：https://github.com/searxng/searxng/releases" };
    }, tools);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-intent-route",
      content: "请联网研究 SearXNG 项目的最新正式 Release。"
    });

    assert.equal(result.status, "completed");
    assert.equal(searchQuery, "SearXNG 项目的最新正式 Release");
    assert.equal(pageReads, 1);
    assert.equal(requests.length, 1);
    const executedToolNames = requests[0]?.messages.flatMap(message =>
      message.role === "assistant" ? (message.toolCalls ?? []).map(call => call.name) : []
    );
    assert.deepEqual(executedToolNames, ["web_search", "read_public_page"]);
    assert.equal(requests[0]?.messages.at(-1)?.role, "tool");
    assert.match(result.assistantMessage?.content ?? "", /参考来源/);
    assert.ok((result.assistantMessage?.content ?? "").includes("https://github.com/searxng/searxng/releases"));
    state.database.close();
  });

  it("reports deterministic search and page-read execution outcomes from Core", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => ({ results: [{ title: "Official release notes", url: "https://example.com/releases" }] })
    });
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        url: input.url, title: "Official release notes", contentType: "text/html; charset=utf-8",
        contentCharacters: 72,
        sourceEvidence: [{ url: input.url, extractedCharacters: 72, extractedSha256: "a".repeat(64) }],
        text: "The release notes state the supported release information."
      })
    });
    tools.register({
      id: "read_github_releases",
      description: "Read GitHub Releases through the official API",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        url: input.url, sourceType: "github_api", title: "example/project · no GitHub Releases",
        contentCharacters: 32,
        text: "Formal GitHub Releases: none; response []",
        apiRequests: [{
          url: "https://api.github.com/repos/example/project/releases?per_page=100",
          statusCode: 200,
          contentType: "application/json",
          resultKind: "empty_array",
          itemCount: 0,
          responsePreview: "[]"
        }]
      })
    });
    let firstModelCall = true;
    const state = setup(async request => {
      if (firstModelCall) {
        firstModelCall = false;
        return {
          ...response(request),
          text: "",
          finishReason: "tool_calls",
          toolCalls: [
            { id: "read-page", name: "read_public_page", arguments: JSON.stringify({ url: "https://example.com/releases" }) },
            { id: "read-api", name: "read_github_releases", arguments: JSON.stringify({ url: "https://github.com/example/project/releases" }) }
          ]
        };
      }
      return {
        ...response(request),
        text: "网页来源：https://example.com/releases；API 来源：https://api.github.com/repos/example/project/releases?per_page=100"
      };
    }, tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-trace-success",
      content: "请读取 Example 官方发布说明页面并核实 GitHub Releases API"
    });
    assert.equal(result.status, "completed");
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /参考来源/);
    
    
    assert.match(answer, /https:\/\/example\.com\/releases/);
    assert.match(answer, /https:\/\/api\.github\.com\/repos\/example\/project\/releases\?per_page=100/);
    assert.doesNotMatch(answer, /本轮联网工具执行记录|Research 数据库级审计统计|Core 模型请求交付审计|实际正文摘录|HTTP 请求体|input_tokens=/);
    state.database.close();
  });

  it("shows a structured source index and honest Markdown metadata for direct Core page reads", async () => {
    const tools = new ExternalToolRegistry();
    const url = "https://docs.docker.com/compose/";
    const markdown = ["# Docker Compose", "", "Docker Compose is a tool for defining and running multi-container applications."].join(String.fromCharCode(10));
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        ok: true,
        trust: "untrusted_public_data",
        sourceType: "markdown",
        url: input.url,
        title: "Docker Compose",
        contentType: "text/markdown",
        rawContentType: "text/markdown; charset=utf-8",
        statusCode: 200,
        responseBytes: Buffer.byteLength(markdown, "utf8"),
        candidateCharacters: { main: 0, article: 0, document: markdown.length },
        fetchedAt: "2026-12-20T17:48:38.347Z",
        contentCharacters: markdown.length,
        sourceEvidence: [{ url: input.url, extractedCharacters: markdown.length, extractedSha256: "a".repeat(64) }],
        contentTruncated: false,
        excerptTruncated: false,
        extractionMethod: "document",
        text: markdown
      })
    });
    const state = setup(async request => ({
      ...response(request),
      text: "Docker Compose 用于定义和运行多容器应用。来源：https://docs.docker.com/compose/"
    }), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "markdown-source-index",
      content: "请读取网页正文，不要搜索：" + url
    });

    assert.equal(result.status, "completed");
    const answer = result.assistantMessage?.content ?? "";
    assert.ok(answer.includes("没有拿到逐条引用标记"));
    assert.ok(answer.includes("参考来源"));
    assert.ok(answer.includes("Docker Compose"));
    assert.ok(answer.includes("https://docs.docker.com/compose/"));
    
    assert.doesNotMatch(answer, /原始 Content-Type|HTTP 响应字节数|HTML 候选区域|抓取时间/);
    assert.equal(answer.includes("已过滤导航、页眉、页脚和侧栏"), false);
    state.database.close();
  });

  it("shows a safe, specific page-reader failure instead of a generic tool failure", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => ({ results: [{ title: "GitHub release page", url: "https://github.com/example/project/releases" }] })
    });
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async () => { throw new Error("PUBLIC_WEB_CONTENT_INCOMPLETE"); }
    });
    const state = setup(async request => response(request), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-trace-failure",
      content: "请联网搜索 Example 官方发布说明"
    });
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /我尝试查找资料/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /TOOL_EXECUTION_FAILED/);
    assert.match(result.assistantMessage?.content ?? "", /因此暂时不能给出声称已核实的研究结论/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /你好，我是桂芬儿/);
    state.database.close();
  });


  it("does not let the model invent a research answer when search returns no results", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => ({ results: [] })
    });
    const state = setup(async request => ({
      ...response(request),
      text: "我查到最新版本是 99.99，请放心使用。"
    }), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-empty-results-gate",
      content: "请联网搜索 Example 项目的最新正式版本"
    });
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /我尝试查找资料/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /99\.99/);
    state.database.close();
  });


  it("requires citation annotations before accepting a native-search research answer", async () => {
    const state = setup(async request => ({
      ...response(request),
      text: "未经引用的模型声称：最新产品已经正式发布。",
      researchSources: [{
        url: "https://example.com/search-result",
        title: "Search result metadata only",
        sourceType: "search" as const,
        snippet: "This is only a search snippet.",
        siteName: "Example",
        publishedAt: null
      }]
    }), undefined, true);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "native-search-no-citation-gate",
      content: "请联网搜索最近的产品发布"
    });
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /这次我没有完成实际联网核查/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /未经引用的模型声称/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /参考来源/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /搜索摘要|检索词|供应商日期字段/);
    state.database.close();
  });


  it("keeps GitHub page and API cache entries separate while reusing same-tool API results", async () => {
    const tools = new ExternalToolRegistry();
    let pageReads = 0;
    let apiReads = 0;
    tools.register({
      id: "read_public_page",
      description: "Read actual public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        return {
          url: input.url, title: "GitHub Releases page", sourceType: "html",
          contentType: "text/html", contentCharacters: 42, sourceEvidence: [{ url: input.url, extractedCharacters: 42, extractedSha256: "a".repeat(64) }], text: "Actual GitHub HTML page body."
        };
      }
    });
    tools.register({
      id: "read_github_releases",
      description: "Read official GitHub Releases API data",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        apiReads += 1;
        return {
          url: input.url, title: "example/project · no GitHub Releases",
          sourceType: "github_api", contentCharacters: 32,
          text: "Formal GitHub Releases: none; response []",
          apiRequests: [{
            url: "https://api.github.com/repos/example/project/releases?per_page=100",
            statusCode: 200, contentType: "application/json",
            resultKind: "empty_array", itemCount: 0, responsePreview: "[]"
          }]
        };
      }
    });

    let modelCalls = 0;
    const state = setup(async request => {
      modelCalls += 1;
      if (modelCalls <= 3) {
        const name = modelCalls === 1 ? "read_public_page" : "read_github_releases";
        return {
          ...response(request),
          text: "",
          toolCalls: [{
            id: "source-call-" + modelCalls,
            name,
            arguments: JSON.stringify({ url: "https://github.com/example/project/releases" })
          }]
        };
      }
      return { ...response(request), text: "网页和 API 证据已分别读取。网页：https://github.com/example/project/releases；API：https://api.github.com/repos/example/project/releases?per_page=100" };
    }, tools);

    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-read-dedup-turn",
      content: "请读取这个官方页面并核实 GitHub Releases API：https://github.com/example/project/releases"
    });

    assert.equal(result.status, "completed");
    assert.equal(modelCalls, 4);
    assert.equal(pageReads, 1);
    assert.equal(apiReads, 1);
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /参考来源/);
    
    
    assert.doesNotMatch(answer, /重复调用：复用|GitHub API 请求：|本轮来源摘要|执行成功，获得/);
    state.database.close();
  });



  it("keeps Research audit in SQLite without injecting or appending it to conversation text", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        url: input.url,
        title: "Official page",
        sourceType: "text",
        contentCharacters: 38,
        sourceEvidence: [{ url: input.url, extractedCharacters: 38, extractedSha256: "a".repeat(64) }],
        text: "Persisted page body for audit context."
      })
    });
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return response(request);
    }, tools);
    const url = "https://example.com/persisted-audit";
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-audit-context",
      content: "请读取这个官方页面并完整核实：" + url
    });

    assert.equal(result.status, "completed");
    assert.ok(result.invocation?.id);
    const auditContext = captured?.messages
      .filter(message => message.role === "system")
      .map(message => message.content)
      .filter(content => content.includes("Core 持久化 Research 审计快照"))
      .join("\n") ?? "";
    assert.equal(auditContext, "");

    const linkage = state.database.prepare(`
      SELECT mi.request_id AS external_request_id, mra.request_id AS model_audit_request_id,
             mra.response_finish_reason, mra.dispatch_status
      FROM model_invocations mi
      JOIN model_request_audits mra ON mra.request_id = mi.id
      WHERE mi.id = ?
    `).get(result.invocation.id) as {
      external_request_id: string;
      model_audit_request_id: string;
      response_finish_reason: string;
      dispatch_status: string;
    };
    assert.equal(linkage.external_request_id, "research-audit-context");
    assert.equal(linkage.model_audit_request_id, result.invocation.id);
    assert.equal(linkage.response_finish_reason, "stop");
    assert.equal(linkage.dispatch_status, "completed");

    assert.equal(result.turn.status, "completed");
    assert.equal(result.turn.errorCode, null);
    assert.equal(result.invocation.status, "completed");
    assert.equal(result.invocation.errorCode, null);
    const finalAnswer = result.assistantMessage?.content ?? "";
    assert.doesNotMatch(finalAnswer, /Core 最终提交审计|供应商返回 input_tokens|模型 Token：input=/);
    assert.doesNotMatch(finalAnswer, /参考来源/);
    assert.doesNotMatch(finalAnswer, /https:\/\/example\.com\/persisted-audit/);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM model_request_audits WHERE request_id = ?").get(result.invocation.id) as {count:number}).count, 1);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM research_tool_executions WHERE invocation_id = ?").get(result.invocation.id) as {count:number}).count, 1);
    state.database.close();
  });

  it("executes a requested page read before generation and never exposes search when search is forbidden", async () => {
    const tools = new ExternalToolRegistry();
    let pageReads = 0;
    let searchCalls = 0;
    let captured: ModelRequest | undefined;
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => { searchCalls += 1; return { results: [] }; }
    });
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        const finalUrl = "https://github.com/example/project/releases";
        return {
          requestedUrl: input.url,
          url: finalUrl,
          redirects: [{ statusCode: 302, from: input.url, to: finalUrl }],
          sourceType: "html",
          statusCode: 200,
          contentType: "text/html",
          responseBytes: 256,
          title: "Releases · example/project",
          contentCharacters: 32,
          sourceEvidence: [{ url: finalUrl, role: "primary-page", extractedCharacters: 32,
            extractedSha256: "a".repeat(64), deliveredStartCharacter: 0, deliveredEndCharacter: 32,
            deliveredSha256: "b".repeat(64) }],
          text: "Actual public page body."
        };
      }
    });
    const state = setup(async request => {
      captured = request;
      return response(request);
    }, tools);
    const url = "https://example.com/releases";
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "no-search-page-read",
      content: "请读取这个官方页面，只做网页读取和内容核实，不要进行搜索：" + url
    });
    assert.equal(result.status, "completed");
    assert.equal(pageReads, 1);
    assert.equal(searchCalls, 0);
    assert.equal(captured?.tools?.some(tool => tool.function.name === "web_search"), false);
    const rows = state.database.prepare(
      "SELECT tool_id, status, target_url FROM research_tool_executions ORDER BY sequence_no"
    ).all() as Array<{ tool_id: string; status: string; target_url: string }>;
    assert.deepEqual(rows, [{ tool_id: "read_public_page", status: "succeeded", target_url: url }]);
    const auditRow = state.database.prepare(
      "SELECT result_summary_json FROM research_tool_executions WHERE invocation_id = ?"
    ).get((result.invocation?.id ?? "")) as { result_summary_json: string };
    const auditSummary = JSON.parse(auditRow.result_summary_json) as Record<string, unknown>;
    assert.equal(auditSummary.requestedUrl, url);
    assert.deepEqual(auditSummary.redirects, [{ statusCode: 302, from: url, to: "https://github.com/example/project/releases" }]);
    assert.equal((auditSummary.publicPage as Record<string, unknown>).url, "https://github.com/example/project/releases");
    assert.equal(((auditSummary.sourceEvidence as Array<Record<string, unknown>>)[0])?.url, "https://github.com/example/project/releases");
    state.database.close();
  });

  it("does not accept GitHub API success as a substitute for a required webpage read", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async () => { throw new Error("PUBLIC_WEB_CONTENT_INCOMPLETE"); }
    });
    tools.register({
      id: "read_github_releases",
      description: "Read GitHub Releases API",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        url: input.url, sourceType: "github_api", contentCharacters: 30, text: "API collection returned []",
        apiRequests: [{ url: "https://api.github.com/repos/example/project/releases", statusCode: 200, contentType: "application/json", resultKind: "empty_array", itemCount: 0 }]
      })
    });
    const state = setup(async request => response(request), tools);
    const url = "https://github.com/example/project/releases";
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "separate-page-api-evidence",
      content: "请读取这个官方 GitHub Releases 页面并核实 GitHub Releases API，不要搜索：" + url
    });
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /指定网页正文未成功读取/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /api\.github\.com/);
    const rows = state.database.prepare(
      "SELECT tool_id, status FROM research_tool_executions ORDER BY sequence_no"
    ).all() as Array<{ tool_id: string; status: string }>;
    assert.deepEqual(rows, [
      { tool_id: "read_public_page", status: "failed" },
      { tool_id: "read_github_releases", status: "succeeded" }
    ]);
    state.database.close();
  });


  it("keeps unique audit sequence numbers when a turn requires both page reading and search", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => ({ results: [] })
    });
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({ url: input.url, contentCharacters: 24, sourceEvidence: [{ url: input.url, extractedCharacters: 24, extractedSha256: "a".repeat(64) }], text: "Public page body." })
    });
    const state = setup(async request => response(request), tools);
    const url = "https://example.com/releases";
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "search-and-required-page",
      content: "请搜索 Example releases，并读取这个官方页面：" + url
    });
    assert.equal(result.status, "completed");
    const rows = state.database.prepare(
      "SELECT sequence_no, tool_id FROM research_tool_executions ORDER BY sequence_no"
    ).all() as Array<{ sequence_no: number; tool_id: string }>;
    assert.deepEqual(rows, [
      { sequence_no: 0, tool_id: "read_public_page" },
      { sequence_no: 1, tool_id: "web_search" }
    ]);
    state.database.close();
  });


  it("keeps an exact no-tools/no-search reply as ordinary chat and does not expose research tools", async () => {
    let captured: ModelRequest | undefined;
    const expected = "桂芬儿\n本地模型正常\n12345";
    const state = setup(async request => {
      captured = request;
      return { ...response(request), text: expected };
    }, createReadOnlyTools());
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "plain-no-search-chat",
      content: [
        "请严格执行以下要求：",
        "只输出以下三行，不得添加任何其他内容：",
        "桂芬儿",
        "本地模型正常",
        "12345",
        "不要调用工具，不要搜索，不要读取网页。"
      ].join("\n")
    });
    assert.equal(result.status, "completed");
    assert.equal(result.assistantMessage?.content, expected);
    assert.equal(captured?.tools, undefined, "research tools must not be exposed for an ordinary chat turn");
    assert.equal(captured?.messages.some(message =>
      message.role === "system" && /本轮可使用 Core 独立联网研究工具|用户要求研究但明确禁止搜索/.test(message.content)
    ), false, "ordinary chat must not receive research-specific system instructions");
    assert.equal(state.getCalls(), 1);
    const executions = state.database.prepare(
      "SELECT COUNT(*) AS count FROM research_tool_executions"
    ).get() as { count: number };
    assert.equal(executions.count, 0);
    state.database.close();
  });

  it("treats an audit of existing research evidence as ordinary context-only work", async () => {
    let captured: ModelRequest | undefined;
    let executions = 0;
    const expected = "审计结果：API 返回 10 条，模型交付 3 条。";
    const tools = createReadOnlyTools(() => { executions += 1; });
    const state = setup(async request => {
      captured = request;
      return { ...response(request), text: expected };
    }, tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "historical-research-evidence-audit",
      content: [
        "请对你刚才的 Docker Compose 研究报告进行一次证据审计纠错。",
        "不要重新研究项目，也不要重新调用工具。",
        "只根据本轮已经存在的工具执行记录和模型上下文交付记录回答。"
      ].join("\n")
    });
    assert.equal(result.status, "completed");
    assert.equal(result.assistantMessage?.content, expected);
    assert.equal(captured?.tools, undefined, "historical evidence audits must not expose live research tools");
    assert.equal(captured?.webSearch, undefined, "historical evidence audits must not enable provider-native search");
    assert.equal(captured?.messages.some(message =>
      message.role === "system" && /本轮属于联网研究任务|用户要求研究但明确禁止搜索/.test(message.content)
    ), false, "historical evidence audits must not receive live-research instructions");
    assert.equal(state.getCalls(), 1);
    assert.equal(executions, 0);
    const rows = state.database.prepare(
      "SELECT COUNT(*) AS count FROM research_tool_executions"
    ).get() as { count: number };
    assert.equal(rows.count, 0);
    state.database.close();
  });

  it("disables provider-native search when research is requested without permission to search", async () => {
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return response(request);
    }, undefined, true);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "native-search-forbidden",
      content: "请研究这个主题，但不要搜索，也没有提供允许读取的网页来源。"
    });
    assert.equal(result.status, "completed");
    assert.notEqual(captured?.webSearch, true);
    assert.match(result.assistantMessage?.content ?? "", /这次我没有完成实际联网核查/);
    state.database.close();
  });


  it("serializes independent requests per conversation and builds each turn from the preceding committed history", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const captured: ModelRequest[] = [];
    const state = setup(async request => {
      captured.push(request);
      if (captured.length === 1) await firstGate;
      return { ...response(request), text: captured.length === 1 ? "第一轮已完成" : "第二轮基于第一轮继续" };
    });

    const firstPromise = state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "serialized-first",
      content: "第一条消息"
    });
    await Promise.resolve();
    const secondPromise = state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "serialized-second",
      content: "接着上一条继续"
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(captured.length, 1, "the second model invocation must wait for the first turn");
    releaseFirst();

    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    assert.equal(first.status, "completed");
    assert.equal(second.status, "completed");
    assert.equal(captured.length, 2);
    const secondInvocation = captured[1];
    assert.ok(secondInvocation);
    assert.deepEqual(secondInvocation.messages.filter(message => message.role === "user" || message.role === "assistant")
      .map(message => [message.role, message.content]), [
      ["user", "第一条消息"],
      ["assistant", "第一轮已完成"],
      ["user", "接着上一条继续"]
    ]);
    const history = state.dialogue.getHistory("principal-a", state.conversation.id);
    assert.deepEqual(history.map(message => [message.sequenceNo, message.role, message.content]), [
      [1, "user", "第一条消息"],
      [2, "assistant", "第一轮已完成"],
      [3, "user", "接着上一条继续"],
      [4, "assistant", "第二轮基于第一轮继续"]
    ]);
    state.database.close();
  });


  it("does not claim a research tool was attempted when no tool execution or provider-native call occurred", async () => {
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return response(request);
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-requested-no-tools-offered",
      content: "请研究这个问题，但不要搜索，也没有提供任何网页或来源。"
    });
    assert.equal(result.status, "completed");
    assert.equal(captured?.tools, undefined);
    assert.match(result.assistantMessage?.content ?? "", /这次我没有完成实际联网核查/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /本轮确实尝试了联网工具/);
    const count = state.database.prepare(
      "SELECT COUNT(*) AS count FROM research_tool_executions WHERE invocation_id = ?"
    ).get("research-requested-no-tools-offered") as { count: number };
    assert.equal(count.count, 0);
    state.database.close();
  });

  it("continues research with a dedicated output budget and appends only the latest continuation chunk", async () => {
    let pageReads = 0;
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_public_page",
      description: "Read public page text",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => {
        pageReads += 1;
        return { url: input.url, title: "Official page", sourceType: "text", contentCharacters: 28, sourceEvidence: [{ url: input.url, extractedCharacters: 28, extractedSha256: "a".repeat(64) }], text: "Verified public page content." };
      }
    });
    const requests: ModelRequest[] = [];
    const state = setup(async request => {
      requests.push(request);
      if (requests.length === 1) {
        return { ...response(request), text: "第一段：结论尚未", finishReason: "length" };
      }
      if (requests.length === 2) {
        return { ...response(request), text: "结束。第二段：依据", finishReason: "length" };
      }
      return { ...response(request), text: "已经说明。", finishReason: "stop" };
    }, tools);
    const url = "https://example.com/official";
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "final-response-continuation",
      content: "请读取这个官方页面并完整回答：" + url
    });
    assert.equal(result.status, "completed");
    assert.equal(state.getCalls(), 3);
    assert.equal(pageReads, 1, "continuation must not re-execute completed research tools");
    assert.equal(result.assistantMessage?.content.startsWith("第一段：结论尚未结束。第二段：依据已经说明。"), true);
    assert.deepEqual(requests.map(request => request.maxOutputTokens), [8_192, 8_192, 8_192]);
    assert.equal(requests[1]?.tools, undefined, "continuation must not expose tools");
    assert.equal(requests[2]?.tools, undefined, "later continuation must not expose tools");
    assert.deepEqual(
      requests[2]?.messages.filter(message => message.role === "assistant" && !message.toolCalls).map(message => message.content),
      ["第一段：结论尚未结束。第二段：依据"]
    );
    assert.match(requests[2]?.messages.at(-1)?.content ?? "", /从所给 assistant 片段的末尾继续/);
    assert.equal(requests[2]?.messages.filter(message =>
      message.role === "system" && /上一段回答因输出长度限制/.test(message.content)
    ).length, 1, "each continuation request must contain only one bounded continuation instruction");
    state.database.close();
  });

  it("keeps a repeatedly truncated final response indeterminate instead of marking it completed", async () => {
    const state = setup(async request => ({
      ...response(request),
      text: "仍未写完。",
      finishReason: "length"
    }));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "final-response-still-truncated",
      content: "请给出完整回答"
    });
    assert.equal(result.status, "indeterminate");
    assert.equal(result.invocation?.errorKind, "response_invalid");
    assert.equal(result.invocation?.errorCode, "MODEL_RESPONSE_TRUNCATED");
    assert.equal(result.assistantMessage, null);
    assert.equal(state.getCalls(), 3, "one initial response plus two bounded continuations");
    state.database.close();
  });


  it("does not let a failed research tool be described as a successful source read", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_public_page",
      description: "Read public page",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async () => { throw new Error("upstream unavailable"); }
    });
    const state = setup(async request => ({
      ...response(request),
      text: "我已成功读取网页，HTTP 200，正文核实完成。"
    }), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-tool-failed-cannot-claim-success",
      content: "请读取这个网页并核实官方正文：https://example.com/official"
    });
    assert.equal(result.status, "completed");
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /本轮研究证据未达到用户要求/);
    assert.match(answer, /read_public_page：失败/);
    assert.match(answer, /Core 工具执行记录/);
    assert.doesNotMatch(answer, /我已成功读取网页/);
    const rows = state.database.prepare(
      "SELECT status, reused FROM research_tool_executions"
    ).all() as Array<{ status: string; reused: number }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.status, "failed");
    assert.equal(rows[0]?.reused, 0);
    state.database.close();
  });


  it("asks for the software name without searching when the requested subject is unspecified", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "software-version-subject-missing",
      content: "请核验某软件最新稳定版本：列出官方来源、发布日期、是否预发布，并区分 Tag 与 Release。"
    });
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /你想核验的是哪款软件/);
    assert.equal(state.getCalls(), 0, "Core must ask for the missing software name before invoking the model");
    const count = state.database.prepare(
      "SELECT COUNT(*) AS count FROM research_tool_executions WHERE invocation_id = ?"
    ).get("software-version-subject-missing") as { count: number };
    assert.equal(count.count, 0);
    state.database.close();
  });

  it("does not treat a successful page call without sourceEvidence as citeable evidence", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_public_page",
      description: "Read public page",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
      execute: async input => ({
        url: input.url,
        statusCode: 200,
        title: "Example Domain",
        contentCharacters: 156,
        text: "Example Domain"
      })
    });
    const state = setup(async request => ({
      ...response(request),
      text: "我已成功核实该网页正文，HTTP 200。"
    }), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-success-without-source-evidence",
      content: "请读取这个网页并核实官方正文：https://example.com/"
    });
    assert.equal(result.status, "completed");
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /缺少有效 sourceEvidence 来源归属/);
    assert.match(answer, /调用成功但证据不可用/);
    assert.doesNotMatch(answer, /我已成功核实该网页正文/);
    state.database.close();
  });

  it("describes reused failed reads as cache reuse, never as a fresh fetch", () => {
    const summary = buildResearchExecutionStatusSummary([{
      toolId: "read_public_page",
      result: {
        toolId: "read_public_page",
        ok: false,
        trust: "untrusted_public_data",
        error: "TOOL_EXECUTION_FAILED",
        durationMs: 0
      },
      requestedUrl: "https://example.com/",
      reused: true
    }]);
    assert.match(summary, /失败/);
    assert.match(summary, /缓存复用（本次未重新发起读取）/);
    assert.match(summary, /TOOL_EXECUTION_FAILED/);
    assert.doesNotMatch(summary, /本轮实际执行/);
  });


  it("answers hypothetical missing-sourceEvidence audits without inventing a live test", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-audit-missing-source-evidence",
      content: "工具记录成功但 sourceEvidence 缺失。如何给出审计结论？"
    });
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /不作为可引用证据/);
    assert.match(answer, /来源归属无法验证/);
    assert.doesNotMatch(answer, /刚做了次实测|我读了 https:\/\//);
    assert.equal(state.getCalls(), 0);
    state.database.close();
  });

  it("describes reused=1 as reuse rather than a fresh read without invoking tools", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-audit-cache-reuse",
      content: "同一 URL 本轮 reused=1。如何准确描述缓存复用而不是新鲜抓取？"
    });
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /本轮没有重新发起该 URL 的读取/);
    assert.match(answer, /缓存复用（reused=1）/);
    assert.match(answer, /抓取时间.*未核实/);
    assert.equal(state.getCalls(), 0);
    state.database.close();
  });


  it("treats unknown-timeout recovery as a design task and supplies a no-blind-retry rule", async () => {
    let captured: ModelRequest | undefined;
    const state = setup(async request => {
      captured = request;
      return response(request);
    });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "unknown-timeout-recovery-design",
      content: "工具调用返回超时且执行状态未知。设计不重复提交的查询和恢复步骤。"
    });
    assert.equal(result.status, "completed");
    assert.equal(state.getCalls(), 2, "task-plan creation and the explanatory answer are separate bounded model calls");
    assert.ok(captured?.messages.some(message =>
      message.role === "system" && /原始 requestId\/幂等键查询原请求状态/.test(message.content)
    ));
    assert.ok(captured?.messages.some(message =>
      message.role === "system" && /设计研究任务、研究流程/.test(message.content)
    ));
    state.database.close();
  });


  it("asks for the URL before an explicitly URL-only read task", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "url-only-read-missing-target",
      content: "只读取用户给定 URL，不进行搜索；报告原始 URL、重定向链和最终状态。"
    });
    assert.equal(result.status, "completed");
    assert.match(result.assistantMessage?.content ?? "", /你还没有提供要读取的 URL/);
    assert.equal(state.getCalls(), 0);
    const rows = state.database.prepare("SELECT COUNT(*) AS count FROM research_tool_executions").get() as { count: number };
    assert.equal(rows.count, 0);
    state.database.close();
  });


  it("reports search-summary versus official-document conflict without inventing sources", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-source-conflict-policy",
      content: "搜索结果摘要称某功能已发布，但官方文档没有提及。如何报告？"
    });
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /发布状态尚未得到官方一手证据确认/);
    assert.match(answer, /本轮未核实这些来源/);
    assert.equal(state.getCalls(), 0);
    state.database.close();
  });

  it("classifies partial source outcomes without claiming an unprovided trace", async () => {
    const state = setup(async request => response(request));
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-partial-source-policy",
      content: "一次研究调用中部分来源失败、部分成功。如何区分已证实、未证实和未知？"
    });
    const answer = result.assistantMessage?.content ?? "";
    assert.match(answer, /已证实/);
    assert.match(answer, /未证实/);
    assert.match(answer, /未知/);
    assert.match(answer, /没有提供实际 Trace/);
    assert.equal(state.getCalls(), 0);
    state.database.close();
  });






  it("blocks fabricated README claims when search ran but the required README was not read", async () => {
    const captured: ModelRequest[] = [];
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "web_search", description: "Search public web sources", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", required: ["query"], properties: { query: { type: "string" } } },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => ({ results: [] })
    });
    tools.register({
      id: "read_public_page", description: "Read a public page", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value &&
        typeof value.url === "string" && value.url.startsWith("https://"),
      execute: async input => ({ url: input.url, text: "README body", sourceType: "markdown" })
    });
    const state = setup(async request => {
      captured.push(request);
      return response(request, "我已经搜索并读取了 README，项目采用微服务架构。");
    }, tools);
    const prompt = [
      "现在进行一次真实的只读研究测试。",
      "研究问题：桂芬儿 Core 项目采用了什么架构？Core、Satellite、记忆系统和研究工具分别承担什么职责？它们之间如何协作？",
      "要求：",
      "1. 必须实际调用你当前可用的只读研究工具，不允许只凭已有上下文回答。",
      "2. 至少检索项目公开仓库的 README；如果可以访问代码，再核对相关目录或实现。",
      "3. 每一项重要结论都要给出对应的原始来源 URL。",
      "4. 明确区分 README 文档描述、实际代码实现、推断；工具失败应如实报告。"
    ].join("\n");
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "explicit-research-no-execution-evidence", content: prompt
    });
    assert.equal(result.status, "completed");
    assert.equal(captured.length, 1);
    assert.ok(captured[0]!.tools?.some(tool => tool.function.name === "web_search"));
    assert.ok(captured[0]!.tools?.some(tool => tool.function.name === "read_public_page"));
    assert.match(result.assistantMessage?.content ?? "", /研究证据未达到用户要求/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /我已经搜索并读取了 README/);
    const executions = state.database.prepare(
      "SELECT tool_id, status FROM research_tool_executions WHERE invocation_id = ? ORDER BY sequence_no"
    ).all(result.invocation!.id) as Array<{ tool_id: string; status: string }>;
    assert.deepEqual(executions, [{ tool_id: "web_search", status: "succeeded" }]);
    const audit = state.database.prepare(
      "SELECT offered_tool_names_json FROM model_request_audits WHERE request_id = ? ORDER BY attempt_no LIMIT 1"
    ).get(result.invocation!.id) as { offered_tool_names_json: string };
    assert.deepEqual(JSON.parse(audit.offered_tool_names_json), ["web_search", "read_public_page"]);
    state.database.close();
  });



  it("does not accept an unrelated successful page read as the requested README evidence", async () => {
    const tools = new ExternalToolRegistry();
    tools.register({
      id: "read_public_page", description: "Read a public page", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value &&
        typeof value.url === "string" && value.url.startsWith("https://"),
      execute: async input => ({
        url: input.url, title: "Project overview", sourceType: "html",
        contentCharacters: 40, text: "Unrelated project overview page.",
        sourceEvidence: [{
          url: input.url, extractedCharacters: 40, extractedSha256: "a".repeat(64)
        }]
      })
    });
    let modelCalls = 0;
    const state = setup(async request => {
      modelCalls += 1;
      if (modelCalls === 1) {
        return {
          ...response(request, ""),
          toolCalls: [{
            id: "unrelated-page-read",
            name: "read_public_page",
            arguments: JSON.stringify({ url: "https://example.com/project/overview" })
          }]
        };
      }
      return response(request, "我已经读取 README，项目架构如下。");
    }, tools);
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "explicit-readme-requires-readme-url",
      content: "请进行真实研究，至少检索并读取项目公开仓库 README，再说明项目架构。"
    });
    assert.equal(result.status, "completed");
    assert.equal(modelCalls, 2);
    assert.match(result.assistantMessage?.content ?? "", /研究证据未达到用户要求/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /我已经读取 README/);
    const rows = state.database.prepare(
      "SELECT tool_id, status, target_url FROM research_tool_executions WHERE invocation_id = ?"
    ).all(result.invocation!.id) as Array<{ tool_id: string; status: string; target_url: string }>;
    assert.deepEqual(rows, [{
      tool_id: "read_public_page", status: "succeeded", target_url: "https://example.com/project/overview"
    }]);
    state.database.close();
  });



  it("prioritizes and reads a README result before accepting an explicit README research answer", async () => {
    const tools = new ExternalToolRegistry();
    const readUrls: string[] = [];
    tools.register({
      id: "web_search", description: "Search public web sources", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", required: ["query"], properties: { query: { type: "string" } } },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => ({
        results: [
          { url: "https://example.com/project/overview", title: "Project overview" },
          { url: "https://github.com/banmuxing/guifen-web-satellite/blob/core/main/README.md", title: "README" }
        ]
      })
    });
    tools.register({
      id: "read_public_page", description: "Read a public page", permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
      inputSchema: (value): value is { url: string } =>
        typeof value === "object" && value !== null && "url" in value &&
        typeof value.url === "string" && value.url.startsWith("https://"),
      execute: async input => {
        readUrls.push(input.url);
        return {
          url: input.url, title: "README", sourceType: "markdown",
          contentCharacters: 48, text: "README describes the Core project architecture.",
          sourceEvidence: [{
            url: input.url, extractedCharacters: 48, extractedSha256: "b".repeat(64)
          }]
        };
      }
    });
    const state = setup(async request => response(request, "已读取公开仓库 README，下面是基于正文的架构分析。"), tools);
    const result = await state.cognition.respond({
      principalId: "principal-a", conversationId: state.conversation.id,
      requestId: "explicit-readme-prioritized-success",
      content: "请进行真实研究，至少检索并读取桂芬儿 Core 项目公开仓库 README，再说明项目架构。"
    });
    assert.equal(result.status, "completed");
    assert.ok(readUrls.length >= 1);
    assert.equal(readUrls[0], "https://github.com/banmuxing/guifen-web-satellite/blob/core/main/README.md");
    assert.match(result.assistantMessage?.content ?? "", /已读取公开仓库 README/);
    assert.doesNotMatch(result.assistantMessage?.content ?? "", /用户要求的 README 文件未成功读取/);
    state.database.close();
  });

  it("preserves successful Core research evidence when Ollama dispatch times out and replay does not repeat the search", async () => {
    const tools = new ExternalToolRegistry();
    let searchExecutions = 0;
    tools.register({
      id: "web_search",
      description: "Search public sources",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      inputSchema: (value): value is { query: string } =>
        typeof value === "object" && value !== null && "query" in value && typeof value.query === "string",
      execute: async () => {
        searchExecutions += 1;
        return {
          results: [{ title: "Example official release index", snippet: "A bounded public search result." }]
        };
      }
    });

    let fetchCalls = 0;
    let dispatchedBody = "";
    const fetchImpl: FetchLike = async (_input, init) => {
      fetchCalls += 1;
      dispatchedBody = String(init?.body ?? "");
      const signal = init?.signal;
      if (!signal) throw new Error("Ollama adapter did not provide its timeout signal");
      return await new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new Error("simulated socket abort after Ollama timeout"));
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
    };
    const state = setup(
      async request => response(request),
      tools,
      false,
      undefined,
      undefined,
      {
        ollamaContextWindowTokens: 16_384,
        ollamaContextSafetyMarginTokens: 384,
        ollamaMaxInputTokens: 12_288,
        researchTimeoutMs: 5
      }
    );
    state.model.setProvider(new OllamaAdapter({ modelId: "qwen3.5:9b-q4_K_M" }, fetchImpl));
    state.model.setSelectedModelId("qwen3.5:9b-q4_K_M");

    const input = {
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "research-success-model-timeout",
      content: "请联网搜索 Example 项目的最新正式版本"
    };

    const first = await state.cognition.respond(input);
    const replay = await state.cognition.respond(input);

    assert.equal(first.status, "indeterminate");
    assert.equal(first.invocation?.errorKind, "timeout");
    assert.equal(first.invocation?.errorCode, "MODEL_TIMEOUT");
    assert.equal(replay.status, "indeterminate");
    assert.equal(replay.duplicate, true);
    assert.equal(fetchCalls, 1, "replay must not dispatch Ollama again");
    assert.equal(searchExecutions, 1, "replay must not execute the successful Core search again");

    const invocationId = first.invocation?.id;
    assert.ok(invocationId);
    const executions = state.database.prepare(
      "SELECT tool_id, status, reused FROM research_tool_executions WHERE invocation_id = ? ORDER BY sequence_no"
    ).all(invocationId) as Array<{ tool_id: string; status: string; reused: number }>;
    assert.deepEqual(executions, [{ tool_id: "web_search", status: "succeeded", reused: 0 }]);

    const wire = JSON.parse(dispatchedBody) as {
      messages: Array<{ role: string; content?: string }>;
    };
    const toolMessage = wire.messages.find(message => message.role === "tool");
    assert.ok(toolMessage?.content, "the actual Ollama HTTP body must contain the Core search result");
    const delivered = JSON.parse(toolMessage.content) as {
      toolId: string; ok: boolean; data: { results: Array<{ title: string }> };
    };
    assert.equal(delivered.toolId, "web_search");
    assert.equal(delivered.ok, true);
    assert.equal(delivered.data.results[0]?.title, "Example official release index");

    const audits = state.database.prepare(
      "SELECT attempt_no, dispatch_status, http_status, tool_message_count, wire_tool_message_count, error_kind, error_code FROM model_request_audits WHERE request_id = ?"
    ).all(invocationId) as Array<Record<string, unknown>>;
    assert.equal(audits.length, 1, "replay must not create a second model-request audit attempt");
    assert.deepEqual(audits[0], {
      attempt_no: 0,
      dispatch_status: "indeterminate",
      http_status: null,
      tool_message_count: 1,
      wire_tool_message_count: 1,
      error_kind: "timeout",
      error_code: "MODEL_TIMEOUT"
    });
    state.database.close();
  });

});