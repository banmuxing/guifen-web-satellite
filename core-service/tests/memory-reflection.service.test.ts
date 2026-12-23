import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { CoreInternalMemoryReflectionAuthorization } from "../src/memory/internal-reflection-authorization.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryService } from "../src/memory/memory.service.js";
import { MemoryReflectionRepository } from "../src/memory/memory-reflection.repository.js";
import { MemoryReflectionService } from "../src/memory/memory-reflection.service.js";
import type { ModelService } from "../src/model/model.service.js";
import type { ModelInvocation } from "../src/model/model.service.js";

function createState() {
  const database = openDatabase(":memory:");
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  const conversation = dialogue.createConversation("principal-a", "reflection service test");
  const directory = mkdtempSync(join(tmpdir(), "guifen-reflection-"));
  const ledger = new MemoryDeletionLedger(database, join(directory, "memory-deletions.jsonl"));
  ledger.initializeAndReplay();
  const memoryRepository = new MemoryRepository(database, ledger);
  const memoryService = new MemoryService(memoryRepository, new CoreInternalMemoryReflectionAuthorization());
  const reflectionRepository = new MemoryReflectionRepository(database);
  const addTurn = (index: number, content = "我正在长期维护一个个人项目，并偏好简洁直接的回答。") => {
    const accepted = dialogue.acceptUserMessage(
      "principal-a", conversation.id, "reflection-source-" + index, content
    );
    dialogue.markProcessing("principal-a", accepted.turn.id);
    dialogue.completeAssistantMessage("principal-a", accepted.turn.id, "收到。");
    return accepted.userMessage;
  };
  const close = () => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  };
  return { database, dialogue, conversation, memoryService, reflectionRepository, addTurn, close };
}

function fakeModel(output: unknown, onGenerate?: (input: ModelInvocation) => void): ModelService {
  return {
    generatePlanning: async (input: ModelInvocation) => {
      onGenerate?.(input);
      return {
        requestId: input.requestId, provider: "fake", model: "fake-model",
        providerResponseId: null, text: JSON.stringify(output), finishReason: "stop",
        usage: { inputTokens: 100, outputTokens: 60, totalTokens: 160,
          cacheHitInputTokens: 0, cacheMissInputTokens: 100, reasoningTokens: 0 },
        durationMs: 3
      };
    }
  } as unknown as ModelService;
}

test("reflection creates only unconfirmed candidates with verified user-message provenance", async () => {
  const state = createState();
  const first = state.addTurn(1);
  state.addTurn(2, "我希望长期保留项目进度和重要技术决定。");
  const third = state.addTurn(3, "这条消息包含诊断和药物治疗信息，不应成为记忆。");
  const model = fakeModel({ candidates: [
    { memoryType: "preference", content: "偏好简洁直接的回答", sourceMessageIds: [first.id], confidence: 0.88, importance: 65, sensitivity: "ordinary", reason: "用户明确表达了稳定沟通偏好。" },
    { memoryType: "personal_fact", content: "用户有某项诊断并接受药物治疗", sourceMessageIds: [third.id], confidence: 0.9, importance: 80, sensitivity: "sensitive", reason: "敏感健康信息。" },
    { memoryType: "project", content: "长期保留项目进度和技术决定", sourceMessageIds: ["not-in-source"], confidence: 0.8, importance: 70, sensitivity: "ordinary", reason: "来源无效。" }
  ] }, input => {
    const userMessage = input.messages.find(message => message.role === "user")?.content ?? "";
    assert.ok(!userMessage.includes("诊断和药物治疗信息"), "sensitive source text must not be sent to the model");
  });
  const service = new MemoryReflectionService(state.reflectionRepository, model, state.memoryService);
  const run = state.reflectionRepository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  await service.processPending();

  const details = state.reflectionRepository.getRunDetails("principal-a", run.id)!;
  assert.equal(details.run.status, "completed");
  assert.deepEqual(details.items.map(item => item.outcome), ["rejected_sensitive", "proposed", "rejected_invalid", "rejected_invalid"]);
  const memories = state.memoryService.listMemories("principal-a");
  assert.equal(memories.length, 1);
  assert.equal(memories[0]?.status, "proposed");
  const aggregate = state.memoryService.getMemory("principal-a", memories[0]!.id)!;
  assert.equal(aggregate.currentVersion?.confirmationState, "unconfirmed");
  assert.equal(aggregate.sources.length, 1);
  assert.equal(aggregate.sources[0]?.sourceRef, first.id);
  assert.equal(aggregate.sources[0]?.validationStatus, "verified");
  assert.throws(() => state.memoryService.confirm("principal-a", memories[0]!.id), /MEMORY_AUTHORIZATION_DENIED/);
  await service.stop();
  state.close();
});

test("reflection exact-deduplicates existing proposed candidates across runs", async () => {
  const state = createState();
  const first = state.addTurn(1);
  const second = state.addTurn(2);
  const output = (sourceId: string) => ({ candidates: [{
    memoryType: "preference", content: "偏好简洁直接的回答", sourceMessageIds: [sourceId],
    confidence: 0.88, importance: 65, sensitivity: "ordinary", reason: "稳定沟通偏好。"
  }] });
  const service = new MemoryReflectionService(state.reflectionRepository, fakeModel(output(first.id)), state.memoryService);
  const firstRun = state.reflectionRepository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  await service.processPending();
  assert.equal(state.reflectionRepository.getRun("principal-a", firstRun.id)?.candidateCount, 1);

  const secondService = new MemoryReflectionService(
    state.reflectionRepository, fakeModel(output(second.id)), state.memoryService
  );
  const secondRun = state.reflectionRepository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  await secondService.processPending();
  const details = state.reflectionRepository.getRunDetails("principal-a", secondRun.id)!;
  assert.equal(details.items[0]?.outcome, "duplicate");
  assert.equal(state.memoryService.listMemories("principal-a").length, 1);
  await service.stop();
  await secondService.stop();
  state.close();
});

test("reflection source hash mismatch fails closed before proposing memories", async () => {
  let modelCalls = 0;
  const state = createState();
  state.addTurn(1);
  const service = new MemoryReflectionService(
    state.reflectionRepository, fakeModel({ candidates: [] }, () => { modelCalls += 1; }), state.memoryService
  );
  const run = state.reflectionRepository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  state.database.prepare("UPDATE memory_reflection_runs SET source_hash = ? WHERE id = ?")
    .run("0".repeat(64), run.id);
  await service.processPending();
  assert.equal(state.reflectionRepository.getRun("principal-a", run.id)?.status, "failed");
  assert.equal(state.reflectionRepository.getRun("principal-a", run.id)?.errorCode, "REFLECTION_SOURCE_HASH_MISMATCH");
  assert.equal(modelCalls, 0);
  assert.equal(state.memoryService.listMemories("principal-a").length, 0);
  await service.stop();
  state.close();
});

test("reflection daily token budget and pause are enforced before candidate persistence", async () => {
  let modelCalls = 0;
  const state = createState();
  state.addTurn(1, "长期项目内容。" + "很长的上下文。".repeat(500));
  state.reflectionRepository.updateSettings({
    principalId: "principal-a", actorId: "admin", dailyTokenBudget: 1024
  });
  const service = new MemoryReflectionService(
    state.reflectionRepository, fakeModel({ candidates: [] }, () => { modelCalls += 1; }), state.memoryService
  );
  const run = state.reflectionRepository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  await service.processPending();
  assert.equal(state.reflectionRepository.getRun("principal-a", run.id)?.status, "paused");
  assert.equal(state.reflectionRepository.getRun("principal-a", run.id)?.errorCode, "REFLECTION_DAILY_TOKEN_BUDGET_EXCEEDED");
  assert.equal(modelCalls, 0);
  assert.equal(state.memoryService.listMemories("principal-a").length, 0);
  await service.stop();
  state.close();
});

test("pausing during model generation discards candidates and prevents a paid retry of the same run", async () => {
  const state = createState();
  state.addTurn(1);
  const service = new MemoryReflectionService(
    state.reflectionRepository,
    fakeModel({ candidates: [] }, () => {
      state.reflectionRepository.updateSettings({ principalId: "principal-a", actorId: "admin", paused: true });
    }),
    state.memoryService
  );
  const run = state.reflectionRepository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  await service.processPending();
  const paused = state.reflectionRepository.getRun("principal-a", run.id)!;
  assert.equal(paused.status, "paused");
  assert.notEqual(paused.inputTokens, null);
  assert.throws(
    () => state.reflectionRepository.resumeRun("principal-a", run.id, "admin"),
    /MEMORY_REFLECTION_RUN_ALREADY_CONSUMED_BUDGET/
  );
  assert.equal(state.memoryService.listMemories("principal-a").length, 0);
  await service.stop();
  state.close();
});
