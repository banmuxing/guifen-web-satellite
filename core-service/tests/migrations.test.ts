import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import Database from "better-sqlite3";
import { openDatabase, openDatabaseReadOnly, openExistingDatabaseForAdminWrite } from "../src/database.js";
import { inspectMigrationPlan, runMigrations } from "../src/migrations.js";
import { identityMigrationV1 } from "../src/identity/identity.migrations.js";
import { dialogueMigrationV2 } from "../src/dialogue/dialogue.migrations.js";
import { cognitionMigrationV3, cognitionMemoryContextMigrationV6 } from "../src/cognition/cognition.migrations.js";
import { memoryMigrationV4, memorySearchMigrationV5, memoryDeletionLedgerMigrationV7 } from "../src/memory/memory.migrations.js";
import { deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10 } from "../src/device/device.migrations.js";

const directories: string[] = [];


function openV9MigrationTestDatabase() {
  const database = new Database(":memory:");
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  runMigrations(database, [
    identityMigrationV1, dialogueMigrationV2, cognitionMigrationV3,
    memoryMigrationV4, memorySearchMigrationV5, cognitionMemoryContextMigrationV6,
    memoryDeletionLedgerMigrationV7, deviceMigrationV8, deviceMemoryScopesMigrationV9
  ]);
  return database;
}

function openTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-migration-test-"));
  directories.push(directory);
  return openDatabase(join(directory, "core.sqlite"));
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core migration runner", () => {
  it("opens an existing database for explicit admin writes without initializing a new one", () => {
    const directory = mkdtempSync(join(tmpdir(), "guifen-admin-write-test-"));
    directories.push(directory);
    const path = join(directory, "core.sqlite");

    assert.throws(() => openExistingDatabaseForAdminWrite(path));

    const serviceDatabase = openDatabase(path);
    const adminDatabase = openExistingDatabaseForAdminWrite(path);
    adminDatabase.exec("CREATE TABLE admin_write_probe (value TEXT NOT NULL)");
    assert.ok(adminDatabase.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_write_probe'"
    ).get());

    adminDatabase.close();
    serviceDatabase.close();
  });

  it("opens the management database in strict read-only mode", () => {
    const directory = mkdtempSync(join(tmpdir(), "guifen-readonly-test-"));
    directories.push(directory);
    const path = join(directory, "core.sqlite");
    const writer = openDatabase(path);
    const reader = openDatabaseReadOnly(path);

    const result = reader.prepare("SELECT COUNT(*) AS count FROM identity_versions").get() as { count: number };
    assert.equal(result.count, 1);
    assert.throws(
      () => reader.exec("CREATE TABLE forbidden_admin_write (value TEXT)"),
      /readonly/i
    );

    reader.close();
    writer.close();
  });

  it("applies each migration once and verifies stable migration names", () => {
    const database = openV9MigrationTestDatabase();
    let executions = 0;
    const migrations = [
      {
        version: 1,
        name: "identity_versioned_storage",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 2,
        name: "dialogue_principals_conversations_turns_messages",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 3,
        name: "cognition_model_invocation_usage_ledger",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 4,
        name: "memory_items_versions_sources_events",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 5,
        name: "memory_fts5_trigram_search_index",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 6,
        name: "cognition_memory_context_audit",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 7,
        name: "memory_independent_deletion_ledger_checkpoint",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 8,
        name: "device_pairing_tokens_and_audit",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 9,
        name: "device_pairing_memory_scopes",
        up: () => { throw new Error("already applied migration must not execute"); }
      },
      {
        version: 10,
        name: "migration_runner_test",
        up: (db: typeof database) => {
          executions += 1;
          db.exec("CREATE TABLE migration_runner_probe (value TEXT NOT NULL)");
        }
      }
    ];

    runMigrations(database, migrations);
    runMigrations(database, migrations);
    assert.equal(executions, 1);
    assert.ok(database.prepare(
      "SELECT 1 FROM schema_migrations WHERE version = 10 AND name = 'migration_runner_test'"
    ).get());

    assert.throws(
      () => runMigrations(database, [
        { version: 1, name: "wrong_identity_name", up: () => undefined },
        { version: 2, name: "dialogue_principals_conversations_turns_messages", up: () => undefined },
        { version: 3, name: "cognition_model_invocation_usage_ledger", up: () => undefined },
        { version: 4, name: "memory_items_versions_sources_events", up: () => undefined },
        { version: 5, name: "memory_fts5_trigram_search_index", up: () => undefined },
        { version: 6, name: "cognition_memory_context_audit", up: () => undefined },
        { version: 7, name: "memory_independent_deletion_ledger_checkpoint", up: () => undefined },
        { version: 8, name: "device_pairing_tokens_and_audit", up: () => undefined },
        { version: 9, name: "device_pairing_memory_scopes", up: () => undefined },
        { version: 10, name: "migration_runner_test", up: () => undefined }
      ]),
      /CORE_MIGRATION_NAME_MISMATCH/
    );
    database.close();
  });

  it("upgrades a real v7 database to v24 without changing existing principal data", () => {
    const directory = mkdtempSync(join(tmpdir(), "guifen-v7-to-v9-test-"));
    directories.push(directory);
    const path = join(directory, "core.sqlite");
    const legacy = new Database(path);
    legacy.pragma("foreign_keys = ON");
    legacy.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);
    runMigrations(legacy, [
      identityMigrationV1,
      dialogueMigrationV2,
      cognitionMigrationV3,
      memoryMigrationV4,
      memorySearchMigrationV5,
      cognitionMemoryContextMigrationV6,
      memoryDeletionLedgerMigrationV7
    ]);
    legacy.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)")
      .run("legacy-principal", "2026-12-15T00:00:00.000Z");
    legacy.close();

    const upgraded = openDatabase(path);
    const migration = upgraded.prepare("SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 1")
      .get() as { version: number; name: string };
    const principal = upgraded.prepare("SELECT id, created_at FROM principals WHERE id = ?")
      .get("legacy-principal") as { id: string; created_at: string };
    const deviceTables = upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('device_pairing_codes', 'device_tokens', 'device_events') ORDER BY name")
      .all() as Array<{ name: string }>;
    const foreignKeyErrors = upgraded.pragma("foreign_key_check") as unknown[];

    assert.equal(migration.version, 24);
    assert.equal(migration.name, "cognition_dialogue_summary_and_project_state_snapshots");
    assert.deepEqual(principal, { id: "legacy-principal", created_at: "2026-12-15T00:00:00.000Z" });
    assert.deepEqual(deviceTables.map(row => row.name), ["device_events", "device_pairing_codes", "device_tokens"]);
    assert.deepEqual(foreignKeyErrors, []);
    assert.ok(upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'core_admin_credentials'").get());
    assert.ok(upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'dialogue_delivery_dispositions'").get());
    assert.equal((upgraded.prepare("SELECT COUNT(*) AS count FROM device_tokens").get() as { count: number }).count, 0);
    const pairingScopes = upgraded.prepare("SELECT name FROM pragma_table_info('device_pairing_codes') WHERE name = 'scopes_json'").get();
    assert.ok(pairingScopes);
    assert.ok(upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_search_executions'").get());
    assert.ok(upgraded.prepare("SELECT name FROM pragma_table_info('conversations') WHERE name = 'title_locked'").get());
    assert.ok(upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'dialogue_summary_snapshots'").get());
    assert.ok(upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'project_state_snapshots'").get());
    assert.ok(upgraded.prepare("SELECT name FROM pragma_table_info('model_invocations') WHERE name = 'dialogue_summary_id'").get());
    assert.ok(upgraded.prepare("SELECT name FROM pragma_table_info('model_invocations') WHERE name = 'project_state_snapshot_id'").get());
    upgraded.close();
  });

  it("preflights pending migrations without writing and reports the exact apply plan", () => {
    const database = new Database(":memory:");
    database.pragma("foreign_keys = ON");
    database.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);
    const migrations = [
      identityMigrationV1, dialogueMigrationV2, cognitionMigrationV3,
      memoryMigrationV4, memorySearchMigrationV5, cognitionMemoryContextMigrationV6,
      memoryDeletionLedgerMigrationV7, deviceMigrationV8, deviceMemoryScopesMigrationV9
    ];
    runMigrations(database, migrations.slice(0, 7));

    const before = database.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get() as { count: number };
    const plan = inspectMigrationPlan(database, migrations);
    const after = database.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get() as { count: number };
    assert.equal(plan.currentVersion, 7);
    assert.equal(plan.latestVersion, 9);
    assert.deepEqual(plan.pending, [
      { version: 8, name: "device_pairing_tokens_and_audit" },
      { version: 9, name: "device_pairing_memory_scopes" }
    ]);
    assert.deepEqual(after, before, "read-only preflight must not apply or record migrations");

    runMigrations(database, migrations);
    const completed = inspectMigrationPlan(database, migrations);
    assert.equal(completed.currentVersion, 9);
    assert.deepEqual(completed.pending, []);
    database.close();
  });

  it("rolls back a failed migration and its schema ledger entry", () => {
    const database = openV9MigrationTestDatabase();

    assert.throws(() => runMigrations(database, [
      { version: 1, name: "identity_versioned_storage", up: () => undefined },
      { version: 2, name: "dialogue_principals_conversations_turns_messages", up: () => undefined },
      { version: 3, name: "cognition_model_invocation_usage_ledger", up: () => undefined },
      {
        version: 4,
        name: "memory_items_versions_sources_events",
        up: () => undefined
      },
      {
        version: 5,
        name: "memory_fts5_trigram_search_index",
        up: () => undefined
      },
      {
        version: 6,
        name: "cognition_memory_context_audit",
        up: () => undefined
      },
      {
        version: 7,
        name: "memory_independent_deletion_ledger_checkpoint",
        up: () => undefined
      },
      {
        version: 8,
        name: "device_pairing_tokens_and_audit",
        up: () => undefined
      },
      {
        version: 9,
        name: "device_pairing_memory_scopes",
        up: () => undefined
      },
      {
        version: 10,
        name: "failing_migration",
        up: (db: typeof database) => {
          db.exec("CREATE TABLE migration_partial_probe (value TEXT NOT NULL)");
          throw new Error("simulated migration failure");
        }
      }
    ]), /simulated migration failure/);

    assert.equal(database.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migration_partial_probe'"
    ).get(), undefined);
    assert.equal(database.prepare(
      "SELECT 1 FROM schema_migrations WHERE version = 10"
    ).get(), undefined);
    database.close();
  });

  it("rejects gaps in the migration sequence", () => {
    const database = openTestDatabase();
    assert.throws(
      () => runMigrations(database, [{ version: 4, name: "skipped_versions", up: () => undefined }]),
      /CORE_MIGRATION_SEQUENCE_INVALID/
    );
    database.close();
  });
});
