import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { recordAutomaticGrowthExperience } from "../src/growth/growth-event.repository.js";
import { GrowthReflectionRepository } from "../src/growth/growth-reflection.repository.js";
import { GrowthReflectionService } from "../src/growth/growth-reflection.service.js";
import type { ModelService } from "../src/model/model.service.js";

function setup() {
  const database = openDatabase(":memory:");
  const directory = mkdtempSync(join(tmpdir(), "guifen-growth-reflection-"));
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("growth-reflection-principal", new Date().toISOString());
  const ledger = new MemoryDeletionLedger(database, join(directory, "memory-deletion-ledger.jsonl"));
  const memories = new MemoryRepository(database, ledger);
  const repository = new GrowthReflectionRepository(database);
  const events = [
    recordAutomaticGrowthExperience(database, {
      principalId: "growth-reflection-principal", subject: "模型调用异常",
      summary: "模型调用以 failed 结束（authentication_error / MODEL_AUTHENTICATION_ERROR）。",
      evidenceKind: "model_invocation", evidenceRef: "invocation-a",
      details: { status: "failed", errorCode: "MODEL_AUTHENTICATION_ERROR" }
    }),
    recordAutomaticGrowthExperience(database, {
      principalId: "growth-reflection-principal", subject: "模型调用异常",
      summary: "模型调用以 failed 结束（timeout / MODEL_TIMEOUT）。",
      evidenceKind: "model_invocation", evidenceRef: "invocation-b",
      details: { status: "failed", errorCode: "MODEL_TIMEOUT" }
    })
  ];
  return { database, directory, memories, repository, events };
}

function fakeModel(text: string, onCall?: (messages: readonly {role:string;content:string}[]) => void): ModelService {
  return {
    generatePlanning: async (input: { messages: readonly {role:string;content:string}[] }) => {
      onCall?.(input.messages);
      return {
        requestId: "growth-reflection-request", provider: "test", model: "test-model",
        providerResponseId: null, text, finishReason: "stop",
        usage: { inputTokens: 120, outputTokens: 90, totalTokens: 210,
          cacheHitInputTokens: 0, cacheMissInputTokens: 120, reasoningTokens: 0 },
        durationMs: 5
      };
    }
  } as unknown as ModelService;
}

test("Growth Reflection turns multiple verified experiences into an unconfirmed, source-linked Memory proposal", async () => {
  const state = setup();
  try {
    const rawUserMessage = "这是不应该进入 Growth Reflection 的用户原始隐私内容。";
    const candidate = {
      memoryType: "project",
      content: "遇到模型调用失败时，先核验错误类别和原始执行状态，再决定下一步；不因不确定结果盲目重试。",
      sourceEventIds: state.events,
      confidence: 0.72,
      importance: 75,
      reason: "两次独立失败都留下了明确错误类别，适合形成可审核的排障提醒。"
    };
    let captured = "";
    const model = fakeModel(JSON.stringify({ candidates: [candidate] }), messages => {
      captured = messages.map(message => message.content).join("\n");
    });
    const service = new GrowthReflectionService(state.database, state.repository, model, state.memories);
    const result = await service.runManual("growth-reflection-principal", "lan-admin");
    assert.equal(result.run.status, "completed");
    assert.equal(result.run.candidateCount, 1);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.outcome, "proposed");
    assert.equal(captured.includes(rawUserMessage), false);
    assert.equal(captured.includes(state.events[0]!), true);
    const memoryId = result.items[0]!.memoryId!;
    const memory = state.memories.getMemory("growth-reflection-principal", memoryId)!;
    assert.equal(memory.item.status, "proposed");
    assert.equal(memory.currentVersion?.confirmationState, "unconfirmed");
    assert.equal(memory.sources.length, 2);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM growth_event_memory_links WHERE memory_id = ? AND status = 'proposed'")
      .get(memoryId) as {count:number}).count, 2);

    const confirmed = state.memories.confirmMemory("growth-reflection-principal", memoryId, {
      principalId: "growth-reflection-principal", actorType: "user", actorId: "user-a"
    });
    assert.equal(confirmed.item.status, "active");
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM growth_event_memory_links WHERE memory_id = ? AND status = 'active'")
      .get(memoryId) as {count:number}).count, 2);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits WHERE action = 'memory_confirmed' AND principal_id = ?")
      .get("growth-reflection-principal") as {count:number}).count, 2);
    assert.throws(
      () => state.repository.reserveRun("growth-reflection-principal", "lan-admin"),
      /GROWTH_REFLECTION_NOT_ENOUGH_NEW_EXPERIENCES/
    );
  } finally {
    state.database.close();
    rmSync(state.directory, { recursive: true, force: true });
  }
});

test("Growth Reflection rejects candidates that cite events outside the reserved evidence set", async () => {
  const state = setup();
  try {
    const candidate = {
      memoryType: "project", content: "一条不应被接受的经验。",
      sourceEventIds: [state.events[0], "invented-event"],
      confidence: 0.8, importance: 60, reason: "来源不完整。"
    };
    const service = new GrowthReflectionService(
      state.database, state.repository, fakeModel(JSON.stringify({ candidates: [candidate] })), state.memories
    );
    const result = await service.runManual("growth-reflection-principal", "lan-admin");
    assert.equal(result.run.status, "completed");
    assert.equal(result.items[0]?.outcome, "rejected_invalid");
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_items WHERE principal_id = ?")
      .get("growth-reflection-principal") as {count:number}).count, 0);
  } finally {
    state.database.close();
    rmSync(state.directory, { recursive: true, force: true });
  }
});

test("Growth Reflection never auto-retries failed or interrupted runs", async () => {
  const state = setup();
  try {
    const failedModel = {
      generatePlanning: async () => { throw new Error("timeout"); }
    } as unknown as ModelService;
    const service = new GrowthReflectionService(state.database, state.repository, failedModel, state.memories);
    await assert.rejects(() => service.runManual("growth-reflection-principal", "lan-admin"), /timeout/);
    const failedRun = state.repository.listRuns("growth-reflection-principal").find(run => run.status === "failed");
    assert.ok(failedRun);
    assert.throws(
      () => state.repository.reserveRun("growth-reflection-principal", "lan-admin"),
      /GROWTH_REFLECTION_NOT_ENOUGH_NEW_EXPERIENCES/
    );

    const next = [
      recordAutomaticGrowthExperience(state.database, {
        principalId: "growth-reflection-principal", subject: "模型调用异常",
        summary: "另一条独立失败经历。", evidenceKind: "model_invocation", evidenceRef: "invocation-c"
      }),
      recordAutomaticGrowthExperience(state.database, {
        principalId: "growth-reflection-principal", subject: "模型调用异常",
        summary: "又一条独立失败经历。", evidenceKind: "model_invocation", evidenceRef: "invocation-d"
      })
    ];
    const reserved = state.repository.reserveRun("growth-reflection-principal", "lan-admin");
    assert.equal(reserved.events.length, 2);
    assert.ok(next.every(id => reserved.events.some(event => event.id === id)));
    assert.equal(state.repository.recoverInterruptedRuns(), 1);
    assert.equal(state.repository.getRunDetails("growth-reflection-principal", reserved.run.id)?.run.status, "indeterminate");
  } finally {
    state.database.close();
    rmSync(state.directory, { recursive: true, force: true });
  }
});
