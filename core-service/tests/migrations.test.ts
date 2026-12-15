import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase, openDatabaseReadOnly, openExistingDatabaseForAdminWrite } from "../src/database.js";
import { runMigrations } from "../src/migrations.js";

const directories: string[] = [];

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
    const database = openTestDatabase();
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
      "SELECT 1 FROM schema_migrations WHERE version = 9 AND name = 'migration_runner_test'"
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
        { version: 9, name: "migration_runner_test", up: () => undefined }
      ]),
      /CORE_MIGRATION_NAME_MISMATCH/
    );
    database.close();
  });

  it("rolls back a failed migration and its schema ledger entry", () => {
    const database = openTestDatabase();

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
      "SELECT 1 FROM schema_migrations WHERE version = 9"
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
