import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { identityMigrationV1 } from "../src/identity/identity.migrations.js";
import { dialogueMigrationV2 } from "../src/dialogue/dialogue.migrations.js";
import { cognitionMigrationV3, cognitionMemoryContextMigrationV6 } from "../src/cognition/cognition.migrations.js";
import { memoryMigrationV4, memorySearchMigrationV5, memoryDeletionLedgerMigrationV7 } from "../src/memory/memory.migrations.js";
import { deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10 } from "../src/device/device.migrations.js";
import { runMigrations } from "../src/migrations.js";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { coreAdminMigrationV11 } from "../src/admin/admin.migrations.js";
import { growthProvenanceMigrationV12 } from "../src/growth/growth.migrations.js";
import { growthAuditPrincipalScopeMigrationV13 } from "../src/growth/growth-audit-scope.migrations.js";

const databases: ReturnType<typeof openDatabase>[] = [];

function openTestDatabase() {
  const database = openDatabase(":memory:");
  databases.push(database);
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run(
    "principal-a",
    "2026-12-15T00:00:00.000Z"
  );
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run(
    "principal-b",
    "2026-12-15T00:00:00.000Z"
  );
  return database;
}

function insertItem(database: ReturnType<typeof openDatabase>, options: {
  id?: string;
  principalId?: string;
  sensitivity?: string;
  authorized?: number;
  currentVersionId?: string | null;
} = {}) {
  const id = options.id ?? "memory-a";
  const principalId = options.principalId ?? "principal-a";
  database.prepare(`
    INSERT INTO memory_items (
      id, principal_id, memory_type, status, sensitivity,
      sensitive_save_authorized, current_version_id, created_at, updated_at
    ) VALUES (?, ?, 'preference', 'proposed', ?, ?, ?, ?, ?)
  `).run(
    id,
    principalId,
    options.sensitivity ?? "ordinary",
    options.authorized ?? 0,
    options.currentVersionId ?? null,
    "2026-12-15T00:00:00.000Z",
    "2026-12-15T00:00:00.000Z"
  );
}

function insertVersion(database: ReturnType<typeof openDatabase>, options: {
  id?: string;
  memoryId?: string;
  principalId?: string;
  versionNo?: number;
} = {}) {
  database.prepare(`
    INSERT INTO memory_versions (
      id, principal_id, memory_id, version_no, content, confirmation_state,
      confidence, importance, change_reason, actor_type, recorded_at
    ) VALUES (?, ?, ?, ?, '喜欢中文回复', 'explicit_remember_request',
      1, 80, '用户明确要求记住', 'user', '2026-12-15T00:00:00.000Z')
  `).run(
    options.id ?? "version-a",
    options.principalId ?? "principal-a",
    options.memoryId ?? "memory-a",
    options.versionNo ?? 1
  );
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("Memory SQLite v4 schema", () => {
  it("upgrades an existing v3 database to v4 without changing prior data", () => {
    const database = new Database(":memory:");
    try {
      database.pragma("foreign_keys = ON");
      database.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
      `);

      const v1toV3 = [
        identityMigrationV1,
        dialogueMigrationV2,
        cognitionMigrationV3
      ];
      runMigrations(database, v1toV3);

      const now = "2026-12-15T00:00:00.000Z";
      database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)")
        .run("principal-existing", now);
      database.prepare(`
        INSERT INTO conversations (id, principal_id, status, created_at, updated_at)
        VALUES (?, ?, 'active', ?, ?)
      `).run("conversation-existing", "principal-existing", now, now);

      runMigrations(database, [...v1toV3, memoryMigrationV4]);
      database.prepare("INSERT INTO memory_items (id, principal_id, memory_type, status, sensitivity, sensitive_save_authorized, created_at, updated_at) VALUES (?, ?, 'preference', 'active', 'ordinary', 0, ?, ?)")
        .run("memory-existing", "principal-existing", now, now);
      database.prepare("INSERT INTO memory_versions (id, principal_id, memory_id, version_no, content, confirmation_state, importance, change_reason, actor_type, recorded_at) VALUES (?, ?, ?, 1, ?, 'explicit_remember_request', 80, 'migration backfill test', 'user', ?)")
        .run("version-existing", "principal-existing", "memory-existing", "桂芬儿喜欢 Unraid 服务器", now);
      database.prepare("UPDATE memory_items SET current_version_id = ? WHERE principal_id = ? AND id = ?")
        .run("version-existing", "principal-existing", "memory-existing");
      database.prepare("INSERT INTO memory_sources (id, principal_id, memory_id, source_kind, source_type, source_ref, source_locator, source_occurred_at, source_captured_at, extraction_method, validation_status, created_at) VALUES (?, ?, ?, 'user_explicit', 'core_event', ?, NULL, NULL, ?, 'migration-test', 'unverified', ?)")
        .run("source-existing", "principal-existing", "memory-existing", "existing-core-ref", now, now);

      runMigrations(database, [...v1toV3, memoryMigrationV4, memorySearchMigrationV5, cognitionMemoryContextMigrationV6, memoryDeletionLedgerMigrationV7, deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10, coreAdminMigrationV11, growthProvenanceMigrationV12, growthAuditPrincipalScopeMigrationV13]);

      const rows = database.prepare(
        "SELECT version, name FROM schema_migrations ORDER BY version"
      ).all() as Array<{ version: number; name: string }>;
      assert.deepEqual(rows.map((row) => row.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
      assert.deepEqual(rows.slice(0, 3).map((row) => row.name), [
        "identity_versioned_storage",
        "dialogue_principals_conversations_turns_messages",
        "cognition_model_invocation_usage_ledger"
      ]);
      assert.equal(
        (database.prepare("SELECT principal_id FROM conversations WHERE id = ?")
          .get("conversation-existing") as { principal_id: string }).principal_id,
        "principal-existing"
      );
      assert.ok(database.prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memory_items'"
      ).get());
      assert.ok(database.prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memory_fts'"
      ).get());
      const indexed = database.prepare("SELECT memory_id FROM memory_fts WHERE memory_fts MATCH ? AND principal_id = ?")
        .all(String.fromCharCode(34) + "桂芬儿" + String.fromCharCode(34), "principal-existing") as Array<{ memory_id: string }>;
      assert.deepEqual(indexed.map(row => row.memory_id), ["memory-existing"]);
      const contextColumns = database.pragma("table_info(model_invocations)") as Array<{ name: string }>;
      assert.ok(contextColumns.some(column => column.name === "memory_context_refs_json"));
      assert.ok(contextColumns.some(column => column.name === "memory_context_policy_version"));
      const preservedSource = database.prepare("SELECT source_kind, source_ref FROM memory_sources WHERE id = ?")
        .get("source-existing") as { source_kind: string; source_ref: string } | undefined;
      assert.deepEqual(preservedSource, { source_kind: "user_explicit", source_ref: "existing-core-ref" });
      assert.deepEqual(database.pragma("foreign_key_check"), []);
    } finally {
      database.close();
    }
  });

  it("applies v4-v34 after v1-v3 and leaves earlier migration names unchanged", () => {
    const database = openTestDatabase();
    const rows = database.prepare(
      "SELECT version, name FROM schema_migrations ORDER BY version"
    ).all() as Array<{ version: number; name: string }>;

    assert.deepEqual(rows.map((row) => row.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34]);
    assert.deepEqual(rows.map((row) => row.name), [
      "identity_versioned_storage",
      "dialogue_principals_conversations_turns_messages",
      "cognition_model_invocation_usage_ledger",
      "memory_items_versions_sources_events",
      "memory_fts5_trigram_search_index",
      "cognition_memory_context_audit",
      "memory_independent_deletion_ledger_checkpoint",
      "device_pairing_tokens_and_audit",
      "device_pairing_memory_scopes",
      "device_terminal_identity_metadata",
      "core_lan_admin_credentials",
      "growth_events_and_agent_memory_provenance",
      "growth_event_audits_principal_scoped_foreign_key",
      "model_provider_credential_vault",
      "model_runtime_selection",
      "model_budget_settings_and_audit",
      "model_multi_provider_selection",
      "research_tool_execution_audit",
      "dialogue_delivery_dispositions",
      "model_request_delivery_audit",
      "model_request_per_source_hash_audit",
      "model_tool_call_pipeline_audit",
      "memory_search_execution_audit_and_conversation_title_lock",
      "cognition_dialogue_summary_and_project_state_snapshots",
      "durable_reasoning_task_plans_steps_events_checkpoints",
      "task_plan_readonly_tool_intents_and_execution_linkage",
      "memory_reflection_runs_settings_and_candidate_audit",
      "task_aware_model_routing_and_audit",
      "model_route_budget_gate_audit",
      "model_ollama_local_provider",
      "model_token_budget_diagnostics",
      "model_request_wire_context_manifest",
      "growth_experience_provenance_and_memory_links",
      "growth_reflection_runs_and_candidate_audit"
    ]);
    assert.deepEqual(database.pragma("foreign_key_check"), []);
  });

  it("enforces same-principal item, version, and current-version relationships", () => {
    const database = openTestDatabase();
    insertItem(database);
    insertVersion(database);
    database.prepare("UPDATE memory_items SET current_version_id = ? WHERE id = ?")
      .run("version-a", "memory-a");

    assert.throws(
      () => database.prepare(`
        INSERT INTO memory_versions (
          id, principal_id, memory_id, version_no, content, confirmation_state,
          importance, change_reason, actor_type, recorded_at
        ) VALUES ('version-b', 'principal-b', 'memory-a', 1, '越权', 'unconfirmed',
          1, 'test', 'test', '2026-12-15T00:00:00.000Z')
      `).run(),
      /FOREIGN KEY constraint failed/
    );

    insertItem(database, {
      id: "memory-b",
      principalId: "principal-b"
    });
    assert.throws(
      () => database.prepare("UPDATE memory_items SET current_version_id = ? WHERE id = ?")
        .run("version-a", "memory-b"),
      /FOREIGN KEY constraint failed/
    );
  });

  it("rejects secret and sensitive memory without explicit save authorization", () => {
    const database = openTestDatabase();
    assert.throws(
      () => insertItem(database, { id: "secret-memory", sensitivity: "secret" }),
      /CHECK constraint failed/
    );
    assert.throws(
      () => insertItem(database, { id: "sensitive-memory", sensitivity: "sensitive" }),
      /CHECK constraint failed/
    );
    assert.doesNotThrow(
      () => insertItem(database, {
        id: "authorized-sensitive",
        sensitivity: "sensitive",
        authorized: 1
      })
    );
  });

  it("physically removes item, versions, and sources while retaining content-free audit and tombstone", () => {
    const database = openTestDatabase();
    insertItem(database);
    insertVersion(database);
    database.prepare("UPDATE memory_items SET current_version_id = ? WHERE id = ?")
      .run("version-a", "memory-a");

    database.prepare(`
      INSERT INTO memory_sources (
        id, principal_id, memory_id, source_kind, source_type, source_ref,
        source_captured_at, extraction_method, validation_status, created_at
      ) VALUES (
        'source-a', 'principal-a', 'memory-a', 'user_remember_request',
        'dialogue_message', 'message-123', '2026-12-15T00:00:00.000Z',
        'explicit-command', 'verified', '2026-12-15T00:00:00.000Z'
      )
    `).run();

    database.prepare(`
      INSERT INTO memory_events (
        id, principal_id, memory_id, event_type, actor_type, reason_code, metadata_json, recorded_at
      ) VALUES (
        'event-delete', 'principal-a', 'memory-a', 'deleted', 'user',
        'USER_REQUESTED_DELETE', '{"tombstoneId":"tombstone-a"}', '2026-12-15T00:00:00.000Z'
      )
    `).run();

    database.prepare(`
      INSERT INTO memory_deletion_tombstones (
        id, principal_id, source_type, source_ref, deleted_at
      ) VALUES (
        'tombstone-a', 'principal-a', 'dialogue_message', 'message-123',
        '2026-12-15T00:00:00.000Z'
      )
    `).run();

    const remove = database.transaction(() => {
      database.prepare("UPDATE memory_events SET memory_id = NULL WHERE principal_id = ? AND memory_id = ?")
        .run("principal-a", "memory-a");
      database.prepare("DELETE FROM memory_items WHERE principal_id = ? AND id = ?")
        .run("principal-a", "memory-a");
    });
    remove();

    assert.equal(database.prepare("SELECT 1 FROM memory_items WHERE id = 'memory-a'").get(), undefined);
    assert.equal(database.prepare("SELECT 1 FROM memory_versions WHERE id = 'version-a'").get(), undefined);
    assert.equal(database.prepare("SELECT 1 FROM memory_sources WHERE id = 'source-a'").get(), undefined);
    assert.deepEqual(
      database.prepare("SELECT principal_id, memory_id, metadata_json FROM memory_events WHERE id = 'event-delete'").get(),
      {
        principal_id: "principal-a",
        memory_id: null,
        metadata_json: '{"tombstoneId":"tombstone-a"}'
      }
    );
    assert.ok(database.prepare("SELECT 1 FROM memory_deletion_tombstones WHERE id = 'tombstone-a'").get());
  });

  it("enforces one active tombstone for the same source including a null locator", () => {
    const database = openTestDatabase();
    const insert = database.prepare(`
      INSERT INTO memory_deletion_tombstones (
        id, principal_id, source_type, source_ref, source_locator, deleted_at
      ) VALUES (?, 'principal-a', 'dialogue_message', 'message-123', NULL, ?)
    `);
    insert.run("tombstone-1", "2026-12-15T00:00:00.000Z");
    assert.throws(
      () => insert.run("tombstone-2", "2026-12-15T00:01:00.000Z"),
      /UNIQUE constraint failed/
    );

    database.prepare("UPDATE memory_deletion_tombstones SET released_at = ? WHERE id = ?")
      .run("2026-12-15T00:02:00.000Z", "tombstone-1");
    assert.doesNotThrow(
      () => insert.run("tombstone-2", "2026-12-15T00:03:00.000Z")
    );
  });

  it("rolls back a partial delete transaction", () => {
    const database = openTestDatabase();
    insertItem(database);
    insertVersion(database);
    database.prepare("UPDATE memory_items SET current_version_id = ? WHERE id = ?")
      .run("version-a", "memory-a");

    const remove = database.transaction(() => {
      database.prepare("UPDATE memory_items SET status = 'retracted' WHERE id = ?").run("memory-a");
      throw new Error("simulated delete failure");
    });
    assert.throws(() => remove(), /simulated delete failure/);
    assert.ok(database.prepare("SELECT 1 FROM memory_items WHERE id = 'memory-a'").get());
    assert.ok(database.prepare("SELECT 1 FROM memory_versions WHERE id = 'version-a'").get());
  });
});
