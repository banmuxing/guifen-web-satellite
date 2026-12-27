import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/database.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import type { CreateMemoryInput } from "../src/memory/memory.types.js";

const databases: ReturnType<typeof openDatabase>[] = [];
const temporaryDirectories: string[] = [];

function createRepository() {
  const database = openDatabase(":memory:");
  databases.push(database);
  const directory = mkdtempSync(join(tmpdir(), "guifen-memory-repository-test-"));
  temporaryDirectories.push(directory);
  const ledgerPath = join(directory, "memory-deletion-ledger.jsonl");
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run(
    "principal-a",
    "2026-12-15T00:00:00.000Z"
  );
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run(
    "principal-b",
    "2026-12-15T00:00:00.000Z"
  );

  const createSourceMessage = (principalId: string, suffix: string, messageId: string) => {
    const now = "2026-12-15T00:00:00.000Z";
    const conversationId = `conversation-${suffix}`;
    const turnId = `turn-${suffix}`;
    database.prepare(`
      INSERT INTO conversations (id, principal_id, status, created_at, updated_at)
      VALUES (?, ?, 'active', ?, ?)
    `).run(conversationId, principalId, now, now);
    database.prepare(`
      INSERT INTO dialogue_turns (
        id, principal_id, conversation_id, request_id, request_fingerprint,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'fingerprint', 'accepted', ?, ?)
    `).run(turnId, principalId, conversationId, `request-${suffix}`, now, now);
    database.prepare(`
      INSERT INTO dialogue_messages (
        id, conversation_id, turn_id, sequence_no, role, content, status, created_at
      ) VALUES (?, ?, ?, 1, 'user', '用户明确表达的内容', 'accepted', ?)
    `).run(messageId, conversationId, turnId, now);
    database.prepare(`
      INSERT INTO dialogue_messages (
        id, conversation_id, turn_id, sequence_no, role, content, status, created_at
      ) VALUES (?, ?, ?, 2, 'assistant', '模型生成的回复', 'completed', ?)
    `).run(`${messageId}-assistant`, conversationId, turnId, now);
  };

  createSourceMessage("principal-a", "a1", "message-123");
  createSourceMessage("principal-a", "a2", "message-456");
  createSourceMessage("principal-b", "b1", "message-b");
  return { database, ledgerPath, repository: new MemoryRepository(database, new MemoryDeletionLedger(database, ledgerPath)) };
}

function memoryInput(overrides: Partial<CreateMemoryInput> = {}): CreateMemoryInput {
  return {
    principalId: "principal-a",
    memoryType: "preference",
    sensitivity: "ordinary",
    content: "用户偏好使用中文交流。",
    confidence: 1,
    importance: 80,
    changeReason: "用户明确要求记住",
    sources: [{
      sourceKind: "user_remember_request",
      sourceType: "dialogue_message",
      sourceRef: "message-123",
      sourceCapturedAt: "2026-12-15T00:00:00.000Z",
      extractionMethod: "explicit-command"
    }],
    ...overrides
  };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("MemoryRepository", () => {
  it("creates proposed memory, initial version, verified Dialogue source and audit event atomically", () => {
    const { database, repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput());

    assert.equal(created.item.status, "proposed");
    assert.equal(created.item.principalId, "principal-a");
    assert.equal(created.item.sensitivity, "ordinary");
    assert.equal(created.currentVersion?.versionNo, 1);
    assert.equal(created.currentVersion?.confirmationState, "unconfirmed");
    assert.equal(created.currentVersion?.actorType, "system");
    assert.equal(created.currentVersion?.actorId, null);
    assert.equal(created.item.sensitiveSaveAuthorized, false);
    assert.equal(created.currentVersion?.content, "用户偏好使用中文交流。");
    assert.equal(created.sources.length, 1);
    assert.equal(created.sources[0]?.validationStatus, "verified");

    const events = database.prepare(
      "SELECT event_type, actor_type, actor_id, reason_code, metadata_json FROM memory_events WHERE principal_id = ?"
    ).all("principal-a") as Array<{ event_type: string; actor_type: string; actor_id: string | null; reason_code: string; metadata_json: string }>;
    assert.deepEqual(events, [{
      event_type: "proposed",
      actor_type: "system",
      actor_id: null,
      reason_code: "MEMORY_PROPOSED",
      metadata_json: "{}"
    }]);
  });


  it("cannot promote a proposed memory by injecting confirmation or actor claims", () => {
    const { database, repository } = createRepository();
    const forged = {
      ...memoryInput(),
      confirmationState: "user_confirmed",
      actorType: "user",
      actorId: "forged-user-id"
    } as CreateMemoryInput & { confirmationState: string; actorType: string; actorId: string };
    const created = repository.createProposedMemory(forged);
    assert.equal(created.item.status, "proposed");
    assert.equal(created.currentVersion?.confirmationState, "unconfirmed");
    assert.equal(created.currentVersion?.actorType, "system");
    assert.equal(created.currentVersion?.actorId, null);
    const event = database.prepare(
      "SELECT actor_type, actor_id FROM memory_events WHERE memory_id = ?"
    ).get(created.item.id) as { actor_type: string; actor_id: string | null };
    assert.deepEqual(event, { actor_type: "system", actor_id: null });
  });

  it("isolates reads and lists by principal", () => {
    const { repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput());

    assert.equal(repository.getMemory("principal-a", created.item.id)?.item.id, created.item.id);
    assert.equal(repository.getMemory("principal-b", created.item.id), null);
    assert.deepEqual(repository.listMemories("principal-b"), []);
    assert.throws(() => repository.listMemories("principal-a", 201), /MEMORY_INVALID_LIST_LIMIT/);
  });

  it("rejects Dialogue source references owned by another principal atomically", () => {
    const { database, repository } = createRepository();
    assert.throws(
      () => repository.createProposedMemory(memoryInput({
        sources: [{
          sourceKind: "user_remember_request",
          sourceType: "dialogue_message",
          sourceRef: "message-b",
          sourceCapturedAt: "2026-12-15T00:00:00.000Z",
          extractionMethod: "explicit-command"
        }]
      })),
      /MEMORY_SOURCE_NOT_FOUND_OR_NOT_OWNED/
    );
    assert.equal(
      (database.prepare("SELECT COUNT(*) AS count FROM memory_items").get() as { count: number }).count,
      0
    );
    assert.equal(
      (database.prepare("SELECT COUNT(*) AS count FROM memory_sources").get() as { count: number }).count,
      0
    );
  });

  it("rejects assistant-generated Dialogue messages as personal fact sources", () => {
    const { repository } = createRepository();
    assert.throws(
      () => repository.createProposedMemory(memoryInput({
        sources: [{
          sourceKind: "assistant_inference",
          sourceType: "dialogue_message",
          sourceRef: "message-123-assistant",
          sourceCapturedAt: "2026-12-15T00:00:00.000Z",
          extractionMethod: "assistant-inference"
        }]
      })),
      /MEMORY_SOURCE_NOT_FOUND_OR_NOT_OWNED/
    );
  });

  it("keeps external source references unverified until a trusted resolver exists", () => {
    const { repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput({
      sources: [{
        sourceKind: "user_explicit",
        sourceType: "public_url",
        sourceRef: "https://example.org/reference",
        sourceCapturedAt: "2026-12-15T00:00:00.000Z",
        extractionMethod: "manual-reference"
      }]
    }));
    assert.equal(created.sources[0]?.validationStatus, "unverified");
  });

  it("blocks sensitive storage until trusted authorization exists, and never stores secrets", () => {
    const { repository } = createRepository();
    assert.throws(
      () => repository.createProposedMemory(memoryInput({ sensitivity: "sensitive" })),
      /MEMORY_SENSITIVE_STORAGE_NOT_YET_SUPPORTED/
    );
    assert.throws(
      () => repository.createProposedMemory(memoryInput({ sensitivity: "secret" })),
      /MEMORY_SECRET_CANNOT_BE_STORED/
    );
  });

  it("hard-deletes memory content and creates source suppression without retaining content", () => {
    const { database, repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput());
    const result = repository.deleteMemory("principal-a", created.item.id, "USER_REQUESTED_DELETE");

    assert.deepEqual(result, { deleted: true, tombstoneCount: 1 });
    assert.equal(repository.getMemory("principal-a", created.item.id), null);
    assert.equal(database.prepare("SELECT 1 FROM memory_versions WHERE memory_id = ?").get(created.item.id), undefined);
    assert.equal(database.prepare("SELECT 1 FROM memory_sources WHERE memory_id = ?").get(created.item.id), undefined);

    const event = database.prepare(
      "SELECT principal_id, memory_id, event_type, actor_type, actor_id, metadata_json FROM memory_events WHERE event_type = 'deleted'"
    ).get() as { principal_id: string; memory_id: string | null; event_type: string; actor_type: string; actor_id: string | null; metadata_json: string };
    assert.equal(event.principal_id, "principal-a");
    assert.equal(event.memory_id, null);
    assert.equal(event.event_type, "deleted");
    assert.equal(event.actor_type, "system");
    assert.equal(event.actor_id, null);
    assert.deepEqual(JSON.parse(event.metadata_json).tombstoneIds.length, 1);
    assert.equal(event.metadata_json.includes("用户偏好使用中文交流"), false);

    const tombstone = database.prepare(
      "SELECT source_type, source_ref, source_locator FROM memory_deletion_tombstones"
    ).get() as { source_type: string; source_ref: string; source_locator: string | null };
    assert.deepEqual(tombstone, {
      source_type: "dialogue_message",
      source_ref: "message-123",
      source_locator: null
    });

    assert.throws(
      () => repository.createProposedMemory(memoryInput()),
      /MEMORY_SOURCE_SUPPRESSED/
    );
    assert.equal(
      (database.prepare("SELECT COUNT(*) AS count FROM memory_items").get() as { count: number }).count,
      0
    );
  });

  it("does not allow a locator-specific re-ingest to bypass whole-source suppression", () => {
    const { repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput());
    repository.deleteMemory("principal-a", created.item.id, "USER_REQUESTED_DELETE");

    assert.throws(
      () => repository.createProposedMemory(memoryInput({
        sources: [{
          sourceKind: "user_remember_request",
          sourceType: "dialogue_message",
          sourceRef: "message-123",
          sourceLocator: "paragraph:2",
          sourceCapturedAt: "2026-12-15T00:01:00.000Z",
          extractionMethod: "explicit-command"
        }]
      })),
      /MEMORY_SOURCE_SUPPRESSED/
    );
  });

  it("does not reveal or delete another principal's memory", () => {
    const { database, repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput());
    assert.deepEqual(
      repository.deleteMemory("principal-b", created.item.id, "USER_REQUESTED_DELETE"),
      { deleted: false, tombstoneCount: 0 }
    );
    assert.ok(repository.getMemory("principal-a", created.item.id));
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number }).count, 0);
  });

  it("replays a durable deletion after the SQLite transaction fails and fails closed until recovery", () => {
    const { database, ledgerPath, repository } = createRepository();
    const created = repository.createProposedMemory(memoryInput());
    database.exec(`
      CREATE TRIGGER memory_test_abort_delete
      BEFORE DELETE ON memory_items
      BEGIN
        SELECT RAISE(ABORT, 'simulated delete failure');
      END;
    `);

    assert.throws(
      () => repository.deleteMemory("principal-a", created.item.id, "USER_REQUESTED_DELETE"),
      /simulated delete failure/
    );
    assert.throws(() => repository.getMemory("principal-a", created.item.id), /MEMORY_LEDGER_UNAVAILABLE/);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number }).count, 0);

    database.exec("DROP TRIGGER memory_test_abort_delete");
    const recovered = new MemoryRepository(database, new MemoryDeletionLedger(database, ledgerPath));
    assert.equal(recovered.getMemory("principal-a", created.item.id), null);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number }).count, 1);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_events WHERE event_type = 'deleted'").get() as { count: number }).count, 1);
  });

  it("detaches superseding references before physically deleting an older item", () => {
    const { database, repository } = createRepository();
    const older = repository.createProposedMemory(memoryInput());
    const newer = repository.createProposedMemory(memoryInput({
      content: "用户后来纠正：偏好中文交流。",
      sources: [{
        sourceKind: "user_correction",
        sourceType: "dialogue_message",
        sourceRef: "message-456",
        sourceCapturedAt: "2026-12-15T00:01:00.000Z",
        extractionMethod: "explicit-correction"
      }]
    }));
    database.prepare(
      "UPDATE memory_items SET supersedes_memory_id = ? WHERE principal_id = ? AND id = ?"
    ).run(older.item.id, "principal-a", newer.item.id);

    assert.equal(
      repository.deleteMemory("principal-a", older.item.id, "USER_REQUESTED_DELETE").deleted,
      true
    );
    const row = database.prepare(
      "SELECT supersedes_memory_id FROM memory_items WHERE principal_id = ? AND id = ?"
    ).get("principal-a", newer.item.id) as { supersedes_memory_id: string | null };
    assert.equal(row.supersedes_memory_id, null);
  });
  it("records user memory corrections as verified Growth experiences without copying memory content", () => {
    const { database, repository } = createRepository();
    const remembered = repository.createRememberedMemory(memoryInput(), {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    const corrected = repository.correctMemory({
      principalId: "principal-a", memoryId: remembered.item.id,
      content: "用户更正后的偏好内容。",
      changeReason: "用户明确纠正",
      sources: [{
        sourceKind: "user_correction", sourceType: "core_event",
        sourceRef: "correction-request-1", sourceCapturedAt: new Date().toISOString(),
        extractionMethod: "user-correction"
      }]
    }, { principalId: "principal-a", actorType: "user", actorId: "user-a" });
    assert.equal(corrected.currentVersion?.content, "用户更正后的偏好内容。");
    const event = database.prepare("SELECT verification_status, verified_by, evidence_kind, origin, summary FROM growth_events WHERE evidence_kind = 'memory_event'")
      .get() as { verification_status: string; verified_by: string; evidence_kind: string; origin: string; summary: string };
    assert.equal(event.verification_status, "user_confirmed");
    assert.equal(event.verified_by, "user-a");
    assert.equal(event.evidence_kind, "memory_event");
    assert.equal(event.origin, "automatic");
    assert.equal(event.summary.includes("用户更正后的偏好内容"), false);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits WHERE action = 'created' AND growth_event_id = (SELECT id FROM growth_events WHERE evidence_kind = 'memory_event')").get() as {count:number}).count, 1);
  });

  it("keeps Growth-derived memory proposed until user confirmation and tracks retraction", () => {
    const { database, repository } = createRepository();
    const now = new Date().toISOString();
    database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, verified_by, verified_at, actor_type, actor_id, occurred_at, recorded_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run("growth-event-memory", "principal-a", "experience_recorded", "工具失败复盘", "一次已核验的只读工具失败经历。", "model_invocation", "invocation-memory", "system_verified", "core-growth-verifier-v1", now, "system", "guifen-core", now, now, "automatic");
    const proposed = repository.createProposedMemory({
      principalId: "principal-a", memoryType: "project", sensitivity: "ordinary",
      content: "遇到该类失败时先核对错误码和执行状态。",
      confidence: 0.7, importance: 70, changeReason: "GROWTH_EVENT_REVIEWED_PROPOSAL",
      sources: [{
        sourceKind: "agent_experience", sourceType: "core_event",
        sourceRef: "growth-event-memory", sourceOccurredAt: now,
        sourceCapturedAt: now, extractionMethod: "growth-memory-v1"
      }]
    }, { principalId: "principal-a", actorType: "system", actorId: "growth-memory-v1" });
    assert.equal(proposed.item.status, "proposed");
    assert.equal(proposed.currentVersion?.confirmationState, "unconfirmed");
    database.prepare("INSERT INTO growth_event_memory_links (id, principal_id, growth_event_id, memory_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?)")
      .run("growth-link-memory", "principal-a", "growth-event-memory", proposed.item.id, now, now);
    const confirmed = repository.confirmMemory("principal-a", proposed.item.id, {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    assert.equal(confirmed.item.status, "active");
    assert.equal((database.prepare("SELECT status FROM growth_event_memory_links WHERE memory_id = ?").get(proposed.item.id) as {status:string}).status, "active");
    repository.retractMemory("principal-a", proposed.item.id, {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    assert.equal((database.prepare("SELECT status FROM growth_event_memory_links WHERE memory_id = ?").get(proposed.item.id) as {status:string}).status, "retracted");
    const actions = database.prepare("SELECT action FROM growth_event_audits WHERE growth_event_id = ? ORDER BY recorded_at, id")
      .all("growth-event-memory") as Array<{action:string}>;
    assert.deepEqual(actions.map(row => row.action).sort(), ["memory_confirmed", "memory_retracted"]);
  });

  it("marks Growth memory provenance deleted when the linked memory is erased", () => {
    const { database, repository } = createRepository();
    const now = new Date().toISOString();
    database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, verified_by, verified_at, actor_type, actor_id, occurred_at, recorded_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run("growth-event-delete", "principal-a", "experience_recorded", "待删除经历", "已核验的经历。", "model_invocation", "invocation-delete", "system_verified", "core-growth-verifier-v1", now, "system", "guifen-core", now, now, "automatic");
    const proposed = repository.createProposedMemory({
      principalId: "principal-a", memoryType: "project", sensitivity: "ordinary",
      content: "这条成长记忆稍后将被删除。",
      confidence: 0.7, importance: 60, changeReason: "GROWTH_EVENT_REVIEWED_PROPOSAL",
      sources: [{
        sourceKind: "agent_experience", sourceType: "core_event",
        sourceRef: "growth-event-delete", sourceOccurredAt: now,
        sourceCapturedAt: now, extractionMethod: "growth-memory-v1"
      }]
    }, { principalId: "principal-a", actorType: "system", actorId: "growth-memory-v1" });
    database.prepare("INSERT INTO growth_event_memory_links (id, principal_id, growth_event_id, memory_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?)")
      .run("growth-link-delete", "principal-a", "growth-event-delete", proposed.item.id, now, now);
    const deleted = repository.deleteMemory("principal-a", proposed.item.id, "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    assert.equal(deleted.deleted, true);
    assert.equal((database.prepare("SELECT status FROM growth_event_memory_links WHERE memory_id = ?").get(proposed.item.id) as {status:string}).status, "deleted");
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits WHERE growth_event_id = ? AND action = 'memory_deleted'").get("growth-event-delete") as {count:number}).count, 1);
  });

  it("invalidates and retracts Growth memory derived from a correction when its source memory is deleted", () => {
    const { database, repository } = createRepository();
    const remembered = repository.createRememberedMemory(memoryInput(), {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    repository.correctMemory({
      principalId: "principal-a", memoryId: remembered.item.id,
      content: "用户修正后的内容。",
      changeReason: "用户明确纠正",
      sources: [{
        sourceKind: "user_correction", sourceType: "core_event",
        sourceRef: "source-correction-1", sourceCapturedAt: new Date().toISOString(),
        extractionMethod: "user-correction"
      }]
    }, { principalId: "principal-a", actorType: "user", actorId: "user-a" });
    const growthEvent = database.prepare("SELECT id FROM growth_events WHERE evidence_kind = 'memory_event'")
      .get() as { id: string };
    const now = new Date().toISOString();
    const derived = repository.createProposedMemory({
      principalId: "principal-a", memoryType: "project", sensitivity: "ordinary",
      content: "由用户纠正反馈形成的经验提案。",
      confidence: 0.7, importance: 70, changeReason: "GROWTH_EVENT_REVIEWED_PROPOSAL",
      sources: [{
        sourceKind: "agent_experience", sourceType: "core_event",
        sourceRef: growthEvent.id, sourceOccurredAt: now,
        sourceCapturedAt: now, extractionMethod: "growth-memory-v1"
      }]
    }, { principalId: "principal-a", actorType: "system", actorId: "growth-memory-v1" });
    database.prepare("INSERT INTO growth_event_memory_links (id, principal_id, growth_event_id, memory_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?)")
      .run("growth-link-cascade", "principal-a", growthEvent.id, derived.item.id, now, now);
    repository.confirmMemory("principal-a", derived.item.id, {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });

    const deleted = repository.deleteMemory("principal-a", remembered.item.id, "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "user-a"
    });
    assert.equal(deleted.deleted, true);
    assert.equal((database.prepare("SELECT verification_status FROM growth_events WHERE id = ?").get(growthEvent.id) as {verification_status:string}).verification_status, "unverified");
    assert.equal((database.prepare("SELECT status FROM memory_items WHERE id = ?").get(derived.item.id) as {status:string}).status, "retracted");
    assert.equal((database.prepare("SELECT status FROM growth_event_memory_links WHERE memory_id = ?").get(derived.item.id) as {status:string}).status, "retracted");
    const actions = database.prepare("SELECT action FROM growth_event_audits WHERE growth_event_id = ?").all(growthEvent.id) as Array<{action:string}>;
    assert.deepEqual(actions.map(row => row.action).sort(), ["created", "evidence_invalidated", "memory_confirmed", "memory_retracted"]);
    assert.deepEqual(repository.searchMemories("principal-a", "由用户纠正反馈形成的经验提案"), []);
  });

});
