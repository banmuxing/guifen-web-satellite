import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";

const directories: string[] = [];
function setup() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-memory-ledger-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const ledgerPath = join(directory, "memory-deletion-ledger.jsonl");
  const database = openDatabase(databasePath);
  const now = "2026-12-15T00:00:00.000Z";
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-a", now);
  database.prepare("INSERT INTO conversations (id, principal_id, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)")
    .run("conversation-a", "principal-a", now, now);
  database.prepare("INSERT INTO dialogue_turns (id, principal_id, conversation_id, request_id, request_fingerprint, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)")
    .run("turn-a", "principal-a", "conversation-a", "request-a", "fingerprint-a", now, now);
  database.prepare("INSERT INTO dialogue_messages (id, conversation_id, turn_id, sequence_no, role, content, status, created_at) VALUES (?, ?, ?, 1, 'user', ?, 'accepted', ?)")
    .run("message-a", "conversation-a", "turn-a", "这是一条不应进入删除账本的私人记忆正文。", now);
  database.prepare("INSERT INTO memory_items (id, principal_id, memory_type, status, sensitivity, sensitive_save_authorized, created_at, updated_at) VALUES (?, ?, 'preference', 'active', 'ordinary', 0, ?, ?)")
    .run("memory-a", "principal-a", now, now);
  database.prepare("INSERT INTO memory_versions (id, principal_id, memory_id, version_no, content, confirmation_state, importance, change_reason, actor_type, actor_id, recorded_at) VALUES (?, ?, ?, 1, ?, 'user_confirmed', 80, 'test', 'user', 'host-admin', ?)")
    .run("version-a", "principal-a", "memory-a", "这是一条不应进入删除账本的私人记忆正文。", now);
  database.prepare("UPDATE memory_items SET current_version_id = ? WHERE principal_id = ? AND id = ?")
    .run("version-a", "principal-a", "memory-a");
  database.prepare("INSERT INTO memory_sources (id, principal_id, memory_id, source_kind, source_type, source_ref, source_locator, source_captured_at, extraction_method, validation_status, created_at) VALUES (?, ?, ?, 'user_remember_request', 'dialogue_message', ?, NULL, ?, 'test', 'verified', ?)")
    .run("source-a", "principal-a", "memory-a", "message-a", now, now);
  database.prepare("INSERT INTO memory_fts (principal_id, memory_id, content) VALUES (?, ?, ?)")
    .run("principal-a", "memory-a", "这是一条不应进入删除账本的私人记忆正文。");
  const ledger = new MemoryDeletionLedger(database, ledgerPath);
  const repository = new MemoryRepository(database, ledger);
  return { directory, databasePath, ledgerPath, database, ledger, repository };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Memory independent deletion ledger", () => {
  it("recovers a missing initial-only ledger as a new auditable generation and replays an interrupted checkpoint update", () => {
    const state = setup();
    const previous = state.database.prepare("SELECT ledger_id, last_sequence, last_hash FROM memory_deletion_ledger_state WHERE singleton_id = 1")
      .get() as { ledger_id: string; last_sequence: number; last_hash: string };
    rmSync(state.ledgerPath, { force: true });

    const recoveryLedger = new MemoryDeletionLedger(state.database, state.ledgerPath);
    const assessment = recoveryLedger.assessMissingInitialLedgerRecovery();
    assert.equal(assessment.eligible, true);
    assert.equal(assessment.reason, "eligible");
    assert.equal(assessment.tombstoneCount, 0);
    assert.equal(assessment.deletedEventCount, 0);

    const recovered = recoveryLedger.recoverMissingInitialLedger();
    const entry = JSON.parse(readFileSync(state.ledgerPath, "utf8").trim()) as {
      eventType: string; previousLedgerId: string; previousSequence: number;
      priorCheckpointHash: string; reasonCode: string;
    };
    assert.equal(entry.eventType, "recovery");
    assert.equal(entry.previousLedgerId, previous.ledger_id);
    assert.equal(entry.previousSequence, previous.last_sequence);
    assert.equal(entry.priorCheckpointHash, previous.last_hash);
    assert.equal(entry.reasonCode, "MISSING_INITIAL_LEDGER_NO_DELETE_HISTORY");

    // Simulate a process crash after the recovery entry was fsynced but before SQLite checkpoint commit.
    state.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = ?, last_hash = ? WHERE singleton_id = 1")
      .run(previous.ledger_id, previous.last_sequence, previous.last_hash);
    new MemoryRepository(state.database, new MemoryDeletionLedger(state.database, state.ledgerPath));
    const restartedLedger = new MemoryDeletionLedger(state.database, state.ledgerPath);
    restartedLedger.initializeAndReplay();
    restartedLedger.assertReady();
    const verified = restartedLedger.verify();
    assert.equal(verified.ledgerId, recovered.ledgerId);
    assert.equal(verified.sequence, 1);
    assert.equal(verified.checkpointSequence, 1);
    assert.equal(verified.replayRequired, false);
    state.database.close();
  });

  it("refuses recovery if a ledger file appears after the initial assessment", () => {
    const state = setup();
    rmSync(state.ledgerPath, { force: true });
    const recoveryLedger = new MemoryDeletionLedger(state.database, state.ledgerPath);
    assert.equal(recoveryLedger.assessMissingInitialLedgerRecovery().eligible, true);

    const unexpected = JSON.stringify({ eventType: "unexpected", sentinel: true }) + "\n";
    writeFileSync(state.ledgerPath, unexpected, { flag: "wx", mode: 0o600 });
    assert.throws(
      () => recoveryLedger.recoverMissingInitialLedger(),
      /MEMORY_LEDGER_RECOVERY_NOT_SAFE:ledger_file_exists/
    );
    assert.equal(readFileSync(state.ledgerPath, "utf8"), unexpected);
    state.database.close();
  });

  it("refuses missing-ledger recovery when deletion tombstones exist", () => {
    const state = setup();
    const now = "2026-12-15T00:04:00.000Z";
    state.database.prepare("INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at) VALUES ('existing-tombstone', 'principal-a', 'dialogue_message', 'message-a', NULL, ?)")
      .run(now);
    rmSync(state.ledgerPath, { force: true });
    const assessment = new MemoryDeletionLedger(state.database, state.ledgerPath).assessMissingInitialLedgerRecovery();
    assert.equal(assessment.eligible, false);
    assert.equal(assessment.reason, "deletion_tombstones_exist");
    assert.throws(() => new MemoryDeletionLedger(state.database, state.ledgerPath).recoverMissingInitialLedger(), /MEMORY_LEDGER_RECOVERY_NOT_SAFE/);
    state.database.close();
  });

  it("refuses missing-ledger recovery when deleted-memory audit events exist", () => {
    const state = setup();
    const now = "2026-12-15T00:04:00.000Z";
    state.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES ('deleted-event', 'principal-a', NULL, 'deleted', 'user', 'host-admin', 'USER_REQUESTED_DELETE', '{}', ?)")
      .run(now);
    rmSync(state.ledgerPath, { force: true });
    const assessment = new MemoryDeletionLedger(state.database, state.ledgerPath).assessMissingInitialLedgerRecovery();
    assert.equal(assessment.eligible, false);
    assert.equal(assessment.reason, "deleted_memory_events_exist");
    state.database.close();
  });

  it("verifies the ledger hash chain and SQLite checkpoint without changing them", () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    const before = state.database.prepare("SELECT last_sequence, last_hash FROM memory_deletion_ledger_state WHERE singleton_id = 1")
      .get() as { last_sequence: number; last_hash: string };
    const result = state.ledger.verify();
    assert.equal(result.sequence, 2);
    assert.equal(result.checkpointSequence, 2);
    assert.equal(result.replayRequired, false);
    assert.equal(result.pendingReleaseIntents, 0);
    assert.equal(result.activeTombstones, 1);
    assert.equal(result.releasedTombstones, 0);
    const after = state.database.prepare("SELECT last_sequence, last_hash FROM memory_deletion_ledger_state WHERE singleton_id = 1")
      .get() as { last_sequence: number; last_hash: string };
    assert.deepEqual(after, before);
    state.database.close();
  });

  it("fails verification when a journaled SQLite tombstone is missing", () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    state.database.prepare("DELETE FROM memory_deletion_tombstones").run();
    assert.throws(() => state.ledger.verify(), /MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH/);
    state.database.close();
  });

  it("fails verification when a SQLite tombstone field differs from its ledger record", () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    state.database.prepare("UPDATE memory_deletion_tombstones SET source_ref = 'tampered-source'").run();
    assert.throws(() => state.ledger.verify(), /MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH/);
    state.database.close();
  });

  it("fails verification when SQLite contains an unjournaled tombstone", () => {
    const state = setup();
    state.database.prepare(
      "INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("extra-tombstone", "principal-a", "dialogue_message", "message-a", null, "2026-12-15T00:05:00.000Z");
    assert.throws(() => state.ledger.verify(), /MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH/);
    state.database.close();
  });

  it("bootstraps pre-existing v6 tombstones into the first independent ledger", () => {
    const state = setup();
    const now = "2026-12-15T00:04:00.000Z";
    state.database.prepare("INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at) VALUES ('legacy-tombstone', 'principal-a', 'dialogue_message', 'message-a', NULL, ?)")
      .run(now);
    state.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = 'pending-initialization', initialized = 0, last_sequence = 0, last_hash = ? WHERE singleton_id = 1")
      .run("0".repeat(64));
    state.database.close();
    rmSync(state.ledgerPath, { force: true });

    const upgraded = openDatabase(state.databasePath);
    const repository = new MemoryRepository(upgraded, new MemoryDeletionLedger(upgraded, state.ledgerPath));
    assert.equal(repository.getMemory("principal-a", "memory-a"), null);
    const ledger = readFileSync(state.ledgerPath, "utf8");
    assert.match(ledger, /"eventType":"bootstrap"/);
    assert.match(ledger, /legacy-tombstone/);
    assert.equal((upgraded.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones WHERE released_at IS NULL").get() as { count: number }).count, 1);
    upgraded.close();
  });

  it("writes and fsyncs a content-free deletion event before purging SQLite memory", () => {
    const state = setup();
    const result = state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    assert.deepEqual(result, { deleted: true, tombstoneCount: 1 });
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_items").get() as { count: number }).count, 0);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_versions").get() as { count: number }).count, 0);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_sources").get() as { count: number }).count, 0);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_fts").get() as { count: number }).count, 0);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number }).count, 1);
    const ledger = readFileSync(state.ledgerPath, "utf8");
    assert.match(ledger, /"eventType":"delete"/);
    assert.doesNotMatch(ledger, /这是一条不应进入删除账本的私人记忆正文/);
    assert.match(ledger, /"actorType":"user"/);
    state.database.close();
  });


  it("replays a durable delete event after the SQLite delete transaction rolls back", () => {
    const state = setup();
    state.database.exec(`
      CREATE TRIGGER fail_memory_delete_audit
      BEFORE INSERT ON memory_events
      WHEN NEW.event_type = 'deleted'
      BEGIN
        SELECT RAISE(ABORT, 'injected audit failure');
      END;
    `);
    assert.throws(() => state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    }), /injected audit failure/);
    assert.ok(readFileSync(state.ledgerPath, "utf8").includes('"eventType":"delete"'));
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_items WHERE id = 'memory-a'").get() as { count: number }).count, 1);
    assert.equal((state.database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number }).count, 0);
    state.database.exec("DROP TRIGGER fail_memory_delete_audit");
    state.database.close();

    const recovered = openDatabase(state.databasePath);
    const repository = new MemoryRepository(recovered, new MemoryDeletionLedger(recovered, state.ledgerPath));
    assert.equal(repository.getMemory("principal-a", "memory-a"), null);
    assert.equal((recovered.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones WHERE released_at IS NULL").get() as { count: number }).count, 1);
    const checkpoint = recovered.prepare("SELECT last_sequence FROM memory_deletion_ledger_state WHERE singleton_id = 1")
      .get() as { last_sequence: number };
    assert.equal(checkpoint.last_sequence, 2);
    recovered.close();
  });

  it("detects a truncated final ledger record instead of silently ignoring it", () => {
    const state = setup();
    state.ledger.beginSuppressionRelease("principal-a", ["not-yet-released"]);
    state.database.close();
    const raw = readFileSync(state.ledgerPath, "utf8");
    writeFileSync(state.ledgerPath, raw.slice(0, -1));
    const reopened = openDatabase(state.databasePath);
    assert.throws(
      () => new MemoryRepository(reopened, new MemoryDeletionLedger(reopened, state.ledgerPath)),
      /MEMORY_LEDGER_TRUNCATED_FINAL_RECORD/
    );
    reopened.close();
  });

  it("reports an appended release intent as replay-required without mutating the checkpoint", () => {
    const state = setup();
    const intent = state.ledger.beginSuppressionRelease("principal-a", ["pending-tombstone"]);
    const result = state.ledger.verify();
    assert.equal(result.replayRequired, true);
    assert.equal(result.sequence, 2);
    assert.equal(result.checkpointSequence, 1);
    assert.equal(result.pendingReleaseIntents, 1);
    assert.equal(result.lastHash, intent.entryHash);
    state.database.close();
  });

  it("replays a newer deletion ledger over an older restored SQLite backup", async () => {
    const state = setup();
    const backupPath = join(state.directory, "before-delete.sqlite");
    await state.database.backup(backupPath);
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    state.database.close();

    copyFileSync(backupPath, state.databasePath);
    const restored = openDatabase(state.databasePath);
    const recoveredRepository = new MemoryRepository(
      restored,
      new MemoryDeletionLedger(restored, state.ledgerPath)
    );
    assert.equal(recoveredRepository.getMemory("principal-a", "memory-a"), null);
    assert.equal((restored.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number }).count, 1);
    assert.equal((restored.prepare("SELECT COUNT(*) AS count FROM memory_fts").get() as { count: number }).count, 0);
    const checkpoint = restored.prepare("SELECT last_sequence FROM memory_deletion_ledger_state").get() as { last_sequence: number };
    assert.equal(checkpoint.last_sequence, 2);
    restored.close();
  });

  it("replays an explicitly committed suppression release over an older backup", async () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    const backupPath = join(state.directory, "after-delete-before-remember.sqlite");
    await state.database.backup(backupPath);
    const now = "2026-12-15T00:03:00.000Z";
    const remembered = state.repository.createRememberedMemory({
      principalId: "principal-a",
      memoryType: "preference",
      sensitivity: "ordinary",
      content: "用户明确要求重新记住的偏好。",
      confidence: 1,
      importance: 80,
      changeReason: "explicit re-remember",
      sources: [{
        sourceKind: "user_remember_request",
        sourceType: "dialogue_message",
        sourceRef: "message-a",
        sourceCapturedAt: now,
        extractionMethod: "explicit-re-remember"
      }]
    }, { principalId: "principal-a", actorType: "user", actorId: "host-admin" });
    assert.equal(remembered.item.status, "active");
    const verification = state.ledger.verify();
    assert.equal(verification.activeTombstones, 0);
    assert.equal(verification.releasedTombstones, 1);
    state.database.close();

    copyFileSync(backupPath, state.databasePath);
    const restored = openDatabase(state.databasePath);
    new MemoryRepository(restored, new MemoryDeletionLedger(restored, state.ledgerPath));
    const tombstone = restored.prepare("SELECT released_at, release_reason_code FROM memory_deletion_tombstones WHERE principal_id = ?")
      .get("principal-a") as { released_at: string | null; release_reason_code: string | null };
    assert.ok(tombstone.released_at);
    assert.equal(tombstone.release_reason_code, "USER_EXPLICIT_REMEMBER");
    const releaseEvent = restored.prepare("SELECT COUNT(*) AS count FROM memory_events WHERE event_type = 'suppression_released'")
      .get() as { count: number };
    assert.equal(releaseEvent.count, 1);
    restored.close();
  });

  it("reapplies suppression when a release intent has no commit event", () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    const tombstone = state.database.prepare("SELECT id FROM memory_deletion_tombstones WHERE principal_id = ?")
      .get("principal-a") as { id: string };
    state.ledger.beginSuppressionRelease("principal-a", [tombstone.id]);
    const verification = state.ledger.verify();
    assert.equal(verification.replayRequired, true);
    assert.equal(verification.pendingReleaseIntents, 1);
    assert.equal(verification.checkpointSequence, 2);

    const now = "2026-12-15T00:02:00.000Z";
    state.database.prepare("UPDATE memory_deletion_tombstones SET released_at = ?, release_reason_code = 'USER_EXPLICIT_REMEMBER' WHERE id = ?")
      .run(now, tombstone.id);
    state.database.prepare("INSERT INTO memory_items (id, principal_id, memory_type, status, sensitivity, sensitive_save_authorized, created_at, updated_at) VALUES ('memory-new', 'principal-a', 'preference', 'active', 'ordinary', 0, ?, ?)")
      .run(now, now);
    state.database.prepare("INSERT INTO memory_versions (id, principal_id, memory_id, version_no, content, confirmation_state, importance, change_reason, actor_type, actor_id, recorded_at) VALUES ('version-new', 'principal-a', 'memory-new', 1, '重新摄入的记忆内容', 'explicit_remember_request', 80, 'test', 'user', 'host-admin', ?)")
      .run(now);
    state.database.prepare("UPDATE memory_items SET current_version_id = 'version-new' WHERE id = 'memory-new'");
    state.database.prepare("INSERT INTO memory_sources (id, principal_id, memory_id, source_kind, source_type, source_ref, source_locator, source_captured_at, extraction_method, validation_status, created_at) VALUES ('source-new', 'principal-a', 'memory-new', 'user_remember_request', 'dialogue_message', 'message-a', NULL, ?, 'test', 'verified', ?)")
      .run(now, now);
    state.database.prepare("INSERT INTO memory_fts (principal_id, memory_id, content) VALUES ('principal-a', 'memory-new', '重新摄入的记忆内容')");

    state.database.close();
    const restored = openDatabase(state.databasePath);
    const repository = new MemoryRepository(restored, new MemoryDeletionLedger(restored, state.ledgerPath));
    assert.equal(repository.getMemory("principal-a", "memory-new"), null);
    const activeTombstone = restored.prepare("SELECT released_at FROM memory_deletion_tombstones WHERE id = ?")
      .get(tombstone.id) as { released_at: string | null };
    assert.equal(activeTombstone.released_at, null);
    assert.equal((restored.prepare("SELECT COUNT(*) AS count FROM memory_fts WHERE memory_id = 'memory-new'").get() as { count: number }).count, 0);
    restored.close();
  });

  it("blocks Memory reads if the ledger file changes while Core is running", () => {
    const state = setup();
    writeFileSync(state.ledgerPath, readFileSync(state.ledgerPath, "utf8") + "tampered\\n");
    assert.throws(
      () => state.repository.getMemory("principal-a", "memory-a"),
      /MEMORY_LEDGER_UNAVAILABLE/
    );
    state.database.close();
  });

  it("fails closed when an initialized ledger is missing", () => {
    const state = setup();
    state.database.close();
    rmSync(state.ledgerPath, { force: true });
    const reopened = openDatabase(state.databasePath);
    assert.throws(
      () => new MemoryRepository(reopened, new MemoryDeletionLedger(reopened, state.ledgerPath)),
      /MEMORY_LEDGER_MISSING/
    );
    reopened.close();
  });

  it("fails closed when a ledger record is modified", () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    state.database.close();
    const raw = readFileSync(state.ledgerPath, "utf8");
    const tampered = raw.replace('"reasonCode":"USER_REQUESTED_DELETE"', '"reasonCode":"ALTERED_DELETE_EVENT"');
    assert.notEqual(tampered, raw);
    rmSync(state.ledgerPath);
    writeFileSync(state.ledgerPath, tampered);
    const reopened = openDatabase(state.databasePath);
    assert.throws(
      () => new MemoryRepository(reopened, new MemoryDeletionLedger(reopened, state.ledgerPath)),
      /MEMORY_LEDGER_HASH_MISMATCH/
    );
    reopened.close();
  });

  it("fails closed when the database checkpoint is ahead of the ledger", () => {
    const state = setup();
    state.repository.deleteMemory("principal-a", "memory-a", "USER_REQUESTED_DELETE", {
      principalId: "principal-a", actorType: "user", actorId: "host-admin"
    });
    state.database.close();
    const lines = readFileSync(state.ledgerPath, "utf8").trimEnd().split("\n");
    writeFileSync(state.ledgerPath, lines[0] + "\n");
    const reopened = openDatabase(state.databasePath);
    assert.throws(
      () => new MemoryRepository(reopened, new MemoryDeletionLedger(reopened, state.ledgerPath)),
      /MEMORY_LEDGER_CHECKPOINT_AHEAD/
    );
    reopened.close();
  });
});
