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

class SearchAuthorization implements MemoryAuthorizationPort {
  actor: MemoryActor | null = { principalId: "principal-a", actorType: "user", actorId: "user-a" };
  actions: MemoryAction[] = [];
  authorize(_principalId: string, action: MemoryAction): MemoryActor | null {
    this.actions.push(action);
    return this.actor;
  }
}

function setup() {
  const database = openDatabase(":memory:");
  databases.push(database);
  const now = "2026-12-15T00:00:00.000Z";
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-a", now);
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-b", now);

  const addSourceMessage = (principalId: string, suffix: string, sequence: number) => {
    const conversationId = "conversation-" + principalId;
    const turnId = "turn-" + suffix;
    const messageId = "message-" + suffix;
    if (!database.prepare("SELECT 1 FROM conversations WHERE id = ?").get(conversationId)) {
      database.prepare("INSERT INTO conversations (id, principal_id, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)")
        .run(conversationId, principalId, now, now);
    }
    database.prepare("INSERT INTO dialogue_turns (id, principal_id, conversation_id, request_id, request_fingerprint, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)")
      .run(turnId, principalId, conversationId, "request-" + suffix, "fingerprint-" + suffix, now, now);
    database.prepare("INSERT INTO dialogue_messages (id, conversation_id, turn_id, sequence_no, role, content, status, created_at) VALUES (?, ?, ?, ?, 'user', ?, 'accepted', ?)")
      .run(messageId, conversationId, turnId, sequence, "用户明确表达", now);
    return messageId;
  };

  const messageA = addSourceMessage("principal-a", "a1", 1);
  const messageA2 = addSourceMessage("principal-a", "a2", 2);
  const messageB = addSourceMessage("principal-b", "b1", 1);
  const repository = new MemoryRepository(database, new MemoryDeletionLedger(database, ":memory:"));
  const authorization = new SearchAuthorization();
  const service = new MemoryService(repository, authorization);

  const input = (principalId: string, sourceRef: string, content: string): CreateMemoryInput => ({
    principalId,
    memoryType: "preference",
    sensitivity: "ordinary",
    content,
    confidence: 1,
    importance: 80,
    changeReason: "检索测试候选",
    sources: [{
      sourceKind: "assistant_inference",
      sourceType: "dialogue_message",
      sourceRef,
      sourceCapturedAt: now,
      extractionMethod: "test-fixture"
    }]
  });

  const createActive = (principalId: string, sourceRef: string, content: string) => {
    const proposed = repository.createProposedMemory(input(principalId, sourceRef, content));
    return repository.confirmMemory(principalId, proposed.item.id, {
      principalId,
      actorType: "user",
      actorId: principalId === "principal-a" ? "user-a" : "user-b"
    });
  };

  return { database, repository, authorization, service, input, createActive, messageA, messageA2, messageB };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("Memory deterministic search", () => {
  it("uses FTS5 trigram for longer Chinese/Latin queries and enforces principal scope in SQL", () => {
    const { repository, createActive } = setup();
    const a = createActive("principal-a", "message-a1", "用户使用 Unraid 服务器，并偏好中文交流。");
    createActive("principal-b", "message-b1", "用户使用 Unraid 服务器。");

    const results = repository.searchMemories("principal-a", "Unraid");
    assert.deepEqual(results.map(result => result.memory.item.id), [a.item.id]);
    assert.equal(results[0]?.matchReason, "fts5_trigram");
  });

  it("uses safe exact substring fallback for one- and two-character queries", () => {
    const { repository, createActive } = setup();
    const a = createActive("principal-a", "message-a1", "用户偏好中文回复。");

    const results = repository.searchMemories("principal-a", "中文");
    assert.deepEqual(results.map(result => result.memory.item.id), [a.item.id]);
    assert.equal(results[0]?.matchReason, "substring");
    assert.deepEqual(repository.searchMemories("principal-a", "语"), []);
  });

  it("treats FTS operators and quotes as literal user text", () => {
    const { repository, createActive } = setup();
    createActive("principal-a", "message-a1", "用户使用 Unraid 服务器。");
    assert.deepEqual(repository.searchMemories("principal-a", 'Unraid" OR *'), []);
  });

  it("filters unconfirmed, expired and retracted memories and respects memory type filters", () => {
    const { database, repository, input, createActive } = setup();
    const active = createActive("principal-a", "message-a1", "用户使用 Unraid 服务器。");
    repository.createProposedMemory(input("principal-a", "message-a2", "候选中包含 Unraid。"));
    database.prepare("UPDATE memory_items SET expires_at = ? WHERE id = ?")
      .run("2020-01-01T00:00:00.000Z", active.item.id);
    assert.deepEqual(repository.searchMemories("principal-a", "Unraid"), []);
    database.prepare("UPDATE memory_items SET expires_at = NULL WHERE id = ?").run(active.item.id);
    repository.retractMemory("principal-a", active.item.id, {
      principalId: "principal-a",
      actorType: "user",
      actorId: "user-a"
    });
    assert.deepEqual(repository.searchMemories("principal-a", "Unraid"), []);
    assert.deepEqual(repository.searchMemories("principal-a", "Unraid", { memoryTypes: ["project"] }), []);
  });

  it("updates the index on correction, removes it on delete and rebuilds it from authoritative rows", () => {
    const { repository, createActive } = setup();
    const active = createActive("principal-a", "message-a1", "用户使用 Unraid 服务器。");
    assert.equal(repository.searchMemories("principal-a", "Unraid").length, 1);

    repository.correctMemory({
      principalId: "principal-a",
      memoryId: active.item.id,
      content: "用户改用 Docker 服务器。",
      changeReason: "用户纠正设备环境",
      sources: [{
        sourceKind: "user_correction",
        sourceType: "dialogue_message",
        sourceRef: "message-a2",
        sourceCapturedAt: "2026-12-15T00:01:00.000Z",
        extractionMethod: "explicit-correction"
      }]
    }, { principalId: "principal-a", actorType: "user", actorId: "user-a" });

    assert.deepEqual(repository.searchMemories("principal-a", "Unraid"), []);
    assert.equal(repository.searchMemories("principal-a", "Docker").length, 1);

    const countBeforeRebuild = repository.rebuildSearchIndex();
    assert.equal(countBeforeRebuild, 1);
    assert.equal(repository.searchMemories("principal-a", "Docker").length, 1);
    repository.deleteMemory("principal-a", active.item.id, "USER_REQUESTED_DELETE", {
      principalId: "principal-a",
      actorType: "user",
      actorId: "user-a"
    });
    assert.deepEqual(repository.searchMemories("principal-a", "Docker"), []);
  });

  it("requires authorization for search and does not expose results across principals", () => {
    const { authorization, service, createActive } = setup();
    const active = createActive("principal-a", "message-a1", "用户使用 Unraid 服务器。");
    authorization.actor = { principalId: "principal-b", actorType: "user", actorId: "user-b" };
    assert.deepEqual(service.search("principal-b", "Unraid"), []);
    authorization.actor = { principalId: "principal-a", actorType: "user", actorId: "user-a" };
    assert.equal(service.search("principal-a", "Unraid")[0]?.memory.item.id, active.item.id);
    authorization.actor = null;
    assert.throws(() => service.search("principal-a", "Unraid"), /MEMORY_AUTHORIZATION_DENIED/);
    assert.ok(authorization.actions.includes("search"));
  });


  it("excludes entries whose only remaining source is under active deletion suppression", () => {
    const { database, repository, createActive } = setup();
    const active = createActive("principal-a", "message-a1", "用户使用 Unraid 服务器。");
    database.prepare("INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at) VALUES (?, ?, ?, ?, NULL, ?)")
      .run("suppression-a", "principal-a", "dialogue_message", "message-a1", "2026-12-15T00:02:00.000Z");
    assert.deepEqual(repository.searchMemories("principal-a", "Unraid"), []);
    database.prepare("UPDATE memory_deletion_tombstones SET released_at = ?, release_reason_code = ? WHERE id = ?")
      .run("2026-12-15T00:03:00.000Z", "USER_EXPLICIT_REMEMBER", "suppression-a");
    assert.equal(repository.searchMemories("principal-a", "Unraid")[0]?.memory.item.id, active.item.id);
  });

  it("validates query length and result limits", () => {
    const { repository } = setup();
    assert.throws(() => repository.searchMemories("principal-a", "词".repeat(201)), /MEMORY_INVALID_SEARCH_QUERY/);
    assert.throws(() => repository.searchMemories("principal-a", "test", { limit: 51 }), /MEMORY_INVALID_SEARCH_LIMIT/);
  });
});
