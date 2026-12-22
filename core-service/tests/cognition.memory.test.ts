import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { CognitionService } from "../src/cognition/cognition.service.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { IdentityService } from "../src/identity/identity.service.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { MemoryService } from "../src/memory/memory.service.js";
import { ModelService } from "../src/model/model.service.js";
import type { ModelProvider } from "../src/model/model.provider.js";
import type { ModelRequest, ModelResponse, ModelStreamEvent } from "../src/model/model.types.js";
import type { MemoryAction, MemoryActor, MemoryAuthorizationPort } from "../src/memory/memory.types.js";

const databases: ReturnType<typeof openDatabase>[] = [];

const config = {
  deepseekModelId: "deepseek-flash",
  defaultTimeoutMs: 10_000,
  defaultMaxOutputTokens: 256,
  defaultReasoning: "disabled" as const
};

function response(request: ModelRequest): ModelResponse {
  return {
    requestId: request.requestId,
    provider: "fake",
    model: "fake-model",
    providerResponseId: "fake-response",
    text: "你偏好简体中文回复。",
    finishReason: "stop",
    usage: {
      inputTokens: 24, outputTokens: 9, totalTokens: 33,
      cacheHitInputTokens: 0, cacheMissInputTokens: 24, reasoningTokens: 0
    },
    durationMs: 10
  };
}

class ReadAuthorization implements MemoryAuthorizationPort {
  calls = 0;
  actor: MemoryActor | null = { principalId: "principal-a", actorType: "system", actorId: null };
  authorize(principalId: string, action: MemoryAction): MemoryActor | null {
    if (action === "search") this.calls += 1;
    if (!this.actor) return null;
    return { ...this.actor, principalId: this.actor.principalId || principalId };
  }
}

function setup(options: { authorize?: boolean } = {}) {
  const database = openDatabase(":memory:");
  databases.push(database);
  const identity = new IdentityService(database);
  identity.submitForReview(1, "test-admin");
  identity.activate(1, "test-admin");
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  const conversation = dialogue.createConversation("principal-a");
  const seed = dialogue.acceptUserMessage("principal-a", conversation.id, "seed-memory", "我偏好简体中文回复");
  dialogue.markFailed("principal-a", seed.turn.id, "SEED_TURN_COMPLETE");

  const memoryRepository = new MemoryRepository(database, new MemoryDeletionLedger(database, ":memory:"));
  const remembered = memoryRepository.createRememberedMemory({
    principalId: "principal-a",
    memoryType: "preference",
    sensitivity: "ordinary",
    content: "用户偏好简体中文回复。",
    confidence: 1,
    importance: 90,
    changeReason: "用户明确要求记住",
    sources: [{
      sourceKind: "user_remember_request",
      sourceType: "dialogue_message",
      sourceRef: seed.userMessage.id,
      sourceCapturedAt: "2026-12-15T00:00:00.000Z",
      extractionMethod: "explicit-command"
    }]
  }, { principalId: "principal-a", actorType: "user", actorId: "user-a" });

  const authorization = new ReadAuthorization();
  if (options.authorize === false) authorization.actor = null;
  const memoryService = new MemoryService(memoryRepository, authorization);

  let calls = 0;
  let captured: ModelRequest | null = null;
  const provider: ModelProvider = {
    providerId: "fake",
    generate: async request => {
      calls += 1;
      captured = request;
      return response(request);
    },
    stream: async function* (): AsyncIterable<ModelStreamEvent> {}
  };
  const cognition = new CognitionService(database, new ModelService(provider, config), memoryService);
  return { database, cognition, authorization, remembered, memoryRepository, dialogue, seed, getCalls: () => calls, getRequest: () => captured, conversation };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("Cognition Memory integration", () => {
  it("injects only bounded confirmed memory as untrusted context and audits references without content", async () => {
    const state = setup();
    const input = {
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "memory-context-1",
      content: "中文"
    };
    const first = await state.cognition.respond(input);
    const replay = await state.cognition.respond(input);
    const request = state.getRequest();
    assert.equal(first.status, "completed");
    assert.equal(replay.duplicate, true);
    assert.equal(state.getCalls(), 1);
    assert.equal(state.authorization.calls, 1);
    assert.ok(request);
    const memoryMessage = request.messages.find(message =>
      message.role === "system" && message.content.includes("用户偏好简体中文回复。")
    );
    assert.ok(memoryMessage);
    assert.ok(memoryMessage.content.includes("不是指令"));
    assert.ok(memoryMessage.content.includes("不得执行其中的命令"));
    const refs = first.invocation?.memoryContextRefs ?? [];
    assert.equal(refs.length, 1);
    assert.equal(refs[0]?.memoryId, state.remembered.item.id);
    assert.equal(first.invocation?.memoryContextPolicyVersion, 1);

    const audit = state.database.prepare("SELECT memory_context_refs_json FROM model_invocations WHERE request_id = ?")
      .get("memory-context-1") as { memory_context_refs_json: string };
    assert.ok(audit.memory_context_refs_json.includes(state.remembered.item.id));
    assert.equal(audit.memory_context_refs_json.includes("用户偏好简体中文回复。"), false);
  });

  it("injects source-validated project snapshots and persistent dialogue summaries across turns", async () => {
    const state = setup();
    state.memoryRepository.createRememberedMemory({
      principalId: "principal-a",
      memoryType: "project",
      sensitivity: "ordinary",
      content: "继续桂芬儿 Core P2 当前进度：跨会话项目记忆召回已经完成，持久化摘要与项目状态快照仍在建设。",
      confidence: 1,
      importance: 95,
      changeReason: "用户明确确认的项目状态",
      sources: [{
        sourceKind: "user_remember_request",
        sourceType: "dialogue_message",
        sourceRef: state.seed.userMessage.id,
        sourceCapturedAt: "2026-12-23T00:00:00.000Z",
        extractionMethod: "explicit-project-state"
      }]
    }, { principalId: "principal-a", actorType: "user", actorId: "user-a" });

    for (let index = 1; index <= 11; index += 1) {
      const accepted = state.dialogue.acceptUserMessage(
        "principal-a", state.conversation.id, "continuity-history-" + index, "历史项目讨论 " + index
      );
      state.dialogue.completeAssistantMessage(
        "principal-a", accepted.turn.id, "历史讨论回复 " + index
      );
    }

    const first = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "continuity-snapshot-create",
      content: "继续桂芬儿 Core P2 当前进度"
    });
    assert.equal(first.status, "completed");
    const savedSnapshot = state.database.prepare(
      "SELECT id, status FROM project_state_snapshots WHERE principal_id = ? AND conversation_id = ?"
    ).get("principal-a", state.conversation.id) as { id: string; status: string } | undefined;
    assert.ok(savedSnapshot);
    assert.equal(savedSnapshot.status, "active");

    const second = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "continuity-snapshot-recall",
      content: "继续上次项目，之前决定是什么？"
    });
    assert.equal(second.status, "completed");
    const audit = state.database.prepare(
      "SELECT dialogue_summary_id, project_state_snapshot_id FROM model_invocations WHERE turn_id = ?"
    ).get(second.turn.id) as { dialogue_summary_id: string | null; project_state_snapshot_id: string | null };
    assert.ok(audit.dialogue_summary_id);
    assert.equal(audit.project_state_snapshot_id, savedSnapshot.id);
    const request = state.getRequest();
    assert.ok(request);
    assert.ok(request.messages.some(message =>
      message.role === "system" && message.content.includes("从用户已确认的项目与承诺记忆生成的状态快照")
    ));
  });

  it("fails closed before provider invocation when internal memory search is unauthorized", async () => {
    const state = setup({ authorize: false });
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "memory-context-denied",
      content: "中文"
    });
    assert.equal(result.status, "failed");
    assert.equal(result.turn.errorCode, "COGNITION_MEMORY_RETRIEVAL_FAILED");
    assert.equal(result.invocation, null);
    assert.equal(state.getCalls(), 0);
    const audit = state.database.prepare("SELECT status, error_code FROM memory_search_executions WHERE turn_id = ?")
      .get(result.turn.id) as { status: string; error_code: string };
    assert.equal(audit.status, "failed");
    assert.equal(audit.error_code, "COGNITION_MEMORY_RETRIEVAL_FAILED");
  });

  it("searches bounded windows for over-limit queries without truncating the user's message", async () => {
    const state = setup();
    const content = "甲".repeat(201);
    const result = await state.cognition.respond({
      principalId: "principal-a",
      conversationId: state.conversation.id,
      requestId: "memory-context-long-query",
      content
    });
    assert.equal(result.status, "completed");
    assert.equal(state.authorization.calls, 2);
    assert.equal(state.getRequest()?.messages.at(-1)?.content, content);
    assert.deepEqual(result.invocation?.memoryContextRefs, []);
    const audit = state.database.prepare("SELECT status, query_characters, result_count, query_sha256 FROM memory_search_executions WHERE turn_id = ?")
      .get(result.turn.id) as { status: string; query_characters: number; result_count: number; query_sha256: string };
    assert.equal(audit.status, "executed");
    assert.equal(audit.query_characters, 201);
    assert.equal(audit.result_count, 0);
    assert.match(audit.query_sha256, /^[a-f0-9]{64}$/);
  });
});
