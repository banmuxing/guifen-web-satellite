import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { MemoryService } from "../src/memory/memory.service.js";
import type {
  MemoryAction,
  MemoryActor,
  MemoryAuthorizationPort,
  CreateMemoryInput
} from "../src/memory/memory.types.js";

const databases: ReturnType<typeof openDatabase>[] = [];

class FakeAuthorizationPort implements MemoryAuthorizationPort {
  actor: MemoryActor | null = { principalId: "principal-a", actorType: "user", actorId: "user-a" };
  readonly actions: MemoryAction[] = [];

  authorize(principalId: string, action: MemoryAction): MemoryActor | null {
    this.actions.push(action);
    if (!this.actor) return null;
    return { ...this.actor, principalId: this.actor.principalId || principalId };
  }
}

function setup() {
  const database = openDatabase(":memory:");
  databases.push(database);
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-a", "2026-12-15T00:00:00.000Z");
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-b", "2026-12-15T00:00:00.000Z");
  const now = "2026-12-15T00:00:00.000Z";
  database.prepare("INSERT INTO conversations (id, principal_id, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)")
    .run("conversation-a", "principal-a", now, now);
  database.prepare("INSERT INTO dialogue_turns (id, principal_id, conversation_id, request_id, request_fingerprint, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)")
    .run("turn-a", "principal-a", "conversation-a", "request-a", "fingerprint-a", now, now);
  database.prepare("INSERT INTO dialogue_turns (id, principal_id, conversation_id, request_id, request_fingerprint, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)")
    .run("turn-b", "principal-a", "conversation-a", "request-b", "fingerprint-b", now, now);
  database.prepare("INSERT INTO dialogue_messages (id, conversation_id, turn_id, sequence_no, role, content, status, created_at) VALUES (?, ?, ?, 1, 'user', ?, 'accepted', ?)")
    .run("message-a", "conversation-a", "turn-a", "用户明确表达", now);
  database.prepare("INSERT INTO dialogue_messages (id, conversation_id, turn_id, sequence_no, role, content, status, created_at) VALUES (?, ?, ?, 2, 'user', ?, 'accepted', ?)")
    .run("message-b", "conversation-a", "turn-b", "用户明确表达", now);
  const authorization = new FakeAuthorizationPort();
  const repository = new MemoryRepository(database, new MemoryDeletionLedger(database, ":memory:"));
  const service = new MemoryService(repository, authorization);
  const input: CreateMemoryInput = {
    principalId: "principal-a",
    memoryType: "preference",
    sensitivity: "ordinary",
    content: "用户喜欢中文交流。",
    confidence: 1,
    importance: 80,
    changeReason: "用户明确要求记住",
    sources: [{
      sourceKind: "assistant_inference",
      sourceType: "dialogue_message",
      sourceRef: "message-a",
      sourceCapturedAt: now,
      extractionMethod: "explicit-command"
    }]
  };
  return { database, authorization, repository, service, input };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("MemoryService", () => {
  it("requires authorization before creating any proposal", () => {
    const { database, authorization, service, input } = setup();
    authorization.actor = null;
    assert.throws(() => service.propose(input), /MEMORY_AUTHORIZATION_DENIED/);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_items").get() as { count: number }).count, 0);
  });

  it("rejects an authorization result bound to another principal", () => {
    const { database, authorization, service, input } = setup();
    authorization.actor = { principalId: "principal-b", actorType: "user", actorId: "user-b" };
    assert.throws(() => service.propose(input), /MEMORY_ACTOR_PRINCIPAL_MISMATCH/);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_items").get() as { count: number }).count, 0);
  });

  it("does not let a system actor confirm a memory as a user", () => {
    const { authorization, service, input } = setup();
    const proposed = service.propose(input);
    authorization.actor = { principalId: "principal-a", actorType: "system", actorId: null };
    assert.throws(() => service.confirm("principal-a", proposed.item.id), /MEMORY_USER_ACTOR_REQUIRED/);
  });


  it("stores an explicit remember request as active and audits deliberate tombstone release", () => {
    const { database, repository, service, input } = setup();
    const explicitInput: CreateMemoryInput = {
      ...input,
      sources: input.sources.map(source => ({ ...source, sourceKind: "user_remember_request" }))
    };
    const original = service.remember(explicitInput);
    assert.equal(original.item.status, "active");
    assert.equal(original.currentVersion?.confirmationState, "explicit_remember_request");
    assert.equal(original.currentVersion?.versionNo, 2);
    assert.throws(() => service.propose(explicitInput), /MEMORY_EXPLICIT_REMEMBER_REQUIRES_REMEMBER_ACTION/);

    service.delete("principal-a", original.item.id, "USER_REQUESTED_DELETE");
    assert.throws(() => service.propose(explicitInput), /MEMORY_EXPLICIT_REMEMBER_REQUIRES_REMEMBER_ACTION/);
    assert.throws(() => repository.createProposedMemory(explicitInput), /MEMORY_SOURCE_SUPPRESSED/);
    const recreated = service.remember(explicitInput);
    assert.notEqual(recreated.item.id, original.item.id);
    assert.equal(recreated.item.status, "active");
    assert.equal(recreated.currentVersion?.confirmationState, "explicit_remember_request");
    const tombstone = database.prepare("SELECT released_at, release_reason_code FROM memory_deletion_tombstones WHERE principal_id = ?")
      .get("principal-a") as { released_at: string | null; release_reason_code: string | null };
    assert.ok(tombstone.released_at);
    assert.equal(tombstone.release_reason_code, "USER_EXPLICIT_REMEMBER");
    const event = database.prepare("SELECT event_type, actor_type, actor_id, metadata_json FROM memory_events WHERE event_type = 'suppression_released'")
      .get() as { event_type: string; actor_type: string; actor_id: string; metadata_json: string };
    assert.equal(event.event_type, "suppression_released");
    assert.equal(event.actor_type, "user");
    assert.equal(event.actor_id, "user-a");
    assert.ok(JSON.parse(event.metadata_json).tombstoneId);
  });

  it("confirms by appending an immutable user-confirmed version and audit event", () => {
    const { database, service, input } = setup();
    const proposed = service.propose(input);
    const active = service.confirm("principal-a", proposed.item.id);
    assert.equal(active.item.status, "active");
    assert.equal(active.currentVersion?.versionNo, 2);
    assert.equal(active.currentVersion?.content, input.content);
    assert.equal(active.currentVersion?.confirmationState, "user_confirmed");
    assert.equal(active.currentVersion?.actorType, "user");
    assert.equal(active.currentVersion?.actorId, "user-a");
    const versions = database.prepare("SELECT version_no, confirmation_state, content FROM memory_versions WHERE memory_id = ? ORDER BY version_no")
      .all(proposed.item.id) as Array<{ version_no: number; confirmation_state: string; content: string }>;
    assert.deepEqual(versions.map(v => [v.version_no, v.confirmation_state, v.content]), [
      [1, "unconfirmed", input.content],
      [2, "user_confirmed", input.content]
    ]);
    const event = database.prepare("SELECT actor_type, actor_id, metadata_json FROM memory_events WHERE event_type = 'confirmed'")
      .get() as { actor_type: string; actor_id: string; metadata_json: string };
    assert.deepEqual(event, { actor_type: "user", actor_id: "user-a", metadata_json: "{}" });
    assert.throws(() => service.confirm("principal-a", proposed.item.id), /MEMORY_NOT_CONFIRMABLE/);
  });

  it("corrects active memory by appending a version and verified user source", () => {
    const { database, service, input } = setup();
    const proposed = service.propose(input);
    service.confirm("principal-a", proposed.item.id);
    const corrected = service.correct({
      principalId: "principal-a",
      memoryId: proposed.item.id,
      content: "用户更正：更喜欢简体中文交流。",
      changeReason: "用户主动纠正",
      sources: [{
        sourceKind: "user_correction",
        sourceType: "dialogue_message",
        sourceRef: "message-b",
        sourceCapturedAt: "2026-12-15T00:01:00.000Z",
        extractionMethod: "explicit-correction"
      }]
    });
    assert.equal(corrected.item.status, "active");
    assert.equal(corrected.currentVersion?.versionNo, 3);
    assert.equal(corrected.currentVersion?.content, "用户更正：更喜欢简体中文交流。");
    assert.equal(corrected.currentVersion?.actorId, "user-a");
    assert.equal(corrected.sources.length, 2);
    assert.equal(corrected.sources[1]?.validationStatus, "verified");
    const versions = database.prepare("SELECT content FROM memory_versions WHERE memory_id = ? ORDER BY version_no")
      .all(proposed.item.id) as Array<{ content: string }>;
    assert.deepEqual(versions.map(v => v.content), [input.content, input.content, "用户更正：更喜欢简体中文交流。"]);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_events WHERE event_type = 'corrected'").get() as { count: number }).count, 1);
  });

  it("rolls back a correction when a source is suppressed", () => {
    const { database, service, input } = setup();
    const proposed = service.propose(input);
    service.confirm("principal-a", proposed.item.id);
    service.delete("principal-a", proposed.item.id, "USER_REQUESTED_DELETE");
    const second = service.propose({
      ...input,
      sources: [{
        sourceKind: "assistant_inference",
        sourceType: "dialogue_message",
        sourceRef: "message-b",
        sourceCapturedAt: "2026-12-15T00:01:00.000Z",
        extractionMethod: "explicit-command"
      }]
    });
    service.confirm("principal-a", second.item.id);
    database.prepare("INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at) VALUES (?, ?, ?, ?, NULL, ?)")
      .run("tombstone-b", "principal-a", "dialogue_message", "message-b", "2026-12-15T00:02:00.000Z");
    assert.throws(() => service.correct({
      principalId: "principal-a",
      memoryId: second.item.id,
      content: "不应写入",
      changeReason: "测试来源抑制",
      sources: [{
        sourceKind: "user_correction",
        sourceType: "dialogue_message",
        sourceRef: "message-b",
        sourceCapturedAt: "2026-12-15T00:03:00.000Z",
        extractionMethod: "explicit-correction"
      }]
    }), /MEMORY_SOURCE_SUPPRESSED/);
    assert.equal(service.getMemory("principal-a", second.item.id)?.currentVersion?.versionNo, 2);
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_events WHERE event_type = 'corrected'").get() as { count: number }).count, 0);
  });

  it("retracts without deleting history and refuses to retract twice", () => {
    const { database, service, input } = setup();
    const proposed = service.propose(input);
    service.confirm("principal-a", proposed.item.id);
    const retracted = service.retract("principal-a", proposed.item.id);
    assert.equal(retracted.status, "retracted");
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM memory_versions WHERE memory_id = ?").get(proposed.item.id) as { count: number }).count, 2);
    assert.throws(() => service.retract("principal-a", proposed.item.id), /MEMORY_NOT_RETRACTABLE/);
  });

  it("records the authorized user as deletion actor while removing memory content", () => {
    const { database, service, input } = setup();
    const proposed = service.propose(input);
    const result = service.delete("principal-a", proposed.item.id, "USER_REQUESTED_DELETE");
    assert.deepEqual(result, { deleted: true, tombstoneCount: 1 });
    assert.equal(service.getMemory("principal-a", proposed.item.id), null);
    const event = database.prepare("SELECT actor_type, actor_id, memory_id, metadata_json FROM memory_events WHERE event_type = 'deleted'")
      .get() as { actor_type: string; actor_id: string; memory_id: string | null; metadata_json: string };
    assert.equal(event.actor_type, "user");
    assert.equal(event.actor_id, "user-a");
    assert.equal(event.memory_id, null);
    assert.equal(event.metadata_json.includes(input.content), false);
  });

  it("authorizes reads and keeps principal scoping", () => {
    const { authorization, service, input } = setup();
    const proposed = service.propose(input);
    authorization.actor = { principalId: "principal-b", actorType: "user", actorId: "user-b" };
    assert.equal(service.getMemory("principal-b", proposed.item.id), null);
    authorization.actor = null;
    assert.throws(() => service.listMemories("principal-a"), /MEMORY_AUTHORIZATION_DENIED/);
  });
});
