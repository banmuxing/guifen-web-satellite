import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { describe, it } from "node:test";
import { identityMigrationV1 } from "../src/identity/identity.migrations.js";
import { dialogueMigrationV2 } from "../src/dialogue/dialogue.migrations.js";
import { cognitionMigrationV3, cognitionMemoryContextMigrationV6 } from "../src/cognition/cognition.migrations.js";
import { memoryMigrationV4, memorySearchMigrationV5, memoryDeletionLedgerMigrationV7 } from "../src/memory/memory.migrations.js";
import { deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10 } from "../src/device/device.migrations.js";
import { coreAdminMigrationV11 } from "../src/admin/admin.migrations.js";
import { growthProvenanceMigrationV12 } from "../src/growth/growth.migrations.js";
import { growthAuditPrincipalScopeMigrationV13 } from "../src/growth/growth-audit-scope.migrations.js";
import { runMigrations } from "../src/migrations.js";
import type { CoreDatabase } from "../src/database.js";

const migrations = [
  identityMigrationV1,
  dialogueMigrationV2,
  cognitionMigrationV3,
  memoryMigrationV4,
  memorySearchMigrationV5,
  cognitionMemoryContextMigrationV6,
  memoryDeletionLedgerMigrationV7,
  deviceMigrationV8,
  deviceMemoryScopesMigrationV9,
  deviceTerminalIdentityMigrationV10,
  coreAdminMigrationV11,
  growthProvenanceMigrationV12,
  growthAuditPrincipalScopeMigrationV13
];

function databaseAtVersion12() {
  const database = new Database(":memory:");
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  runMigrations(database, migrations.slice(0, 12));
  return database;
}

function seedPrincipalsAndGrowthEvent(database: CoreDatabase) {
  const now = "2026-12-17T00:00:00.000Z";
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-a", now);
  database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("principal-b", now);
  database.prepare(`
    INSERT INTO growth_events (
      id, principal_id, event_type, subject, summary, evidence_kind,
      evidence_ref, verification_status, actor_type, actor_id, occurred_at, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "growth-event-a", "principal-a", "preference_formed", "开源硬件",
    "桂芬儿形成了对开源硬件的兴趣。", "user_confirmation", "用户明确确认",
    "unverified", "agent", "guifen", now, now
  );
  return now;
}

function insertAudit(database: CoreDatabase, principalId: string, now: string, auditId = "audit-a") {
  database.prepare(`
    INSERT INTO growth_event_audits (
      id, growth_event_id, principal_id, action,
      actor_type, actor_id, summary, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    auditId, "growth-event-a", principalId, "created",
    "user", "lan-admin", "管理员登记成长事件。", now
  );
}

describe("Growth audit principal-scoped migration v13", () => {
  it("preserves valid audit rows and prevents cross-principal event references", () => {
    const database = databaseAtVersion12();
    try {
      const now = seedPrincipalsAndGrowthEvent(database);
      insertAudit(database, "principal-a", now);

      runMigrations(database, migrations);

      const audit = database.prepare(
        "SELECT id, growth_event_id, principal_id, action, actor_id FROM growth_event_audits WHERE id = ?"
      ).get("audit-a") as {
        id: string; growth_event_id: string; principal_id: string; action: string; actor_id: string;
      };
      assert.deepEqual(audit, {
        id: "audit-a",
        growth_event_id: "growth-event-a",
        principal_id: "principal-a",
        action: "created",
        actor_id: "lan-admin"
      });
      assert.deepEqual(database.pragma("foreign_key_check"), []);
      assert.equal(
        (database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number }).version,
        13
      );

      assert.throws(
        () => insertAudit(database, "principal-b", now, "audit-b"),
        /FOREIGN KEY constraint failed/
      );
      assert.equal(
        (database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits").get() as { count: number }).count,
        1
      );
    } finally {
      database.close();
    }
  });

  it("fails closed and leaves the v12 schema intact when an old audit row has mismatched ownership", () => {
    const database = databaseAtVersion12();
    try {
      const now = seedPrincipalsAndGrowthEvent(database);
      insertAudit(database, "principal-b", now);

      assert.throws(
        () => runMigrations(database, migrations),
        /CORE_GROWTH_AUDIT_PRINCIPAL_MISMATCH/
      );

      const applied = database.prepare(
        "SELECT MAX(version) AS version FROM schema_migrations"
      ).get() as { version: number };
      assert.equal(applied.version, 12);
      assert.equal(
        (database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits WHERE principal_id = 'principal-b'").get() as { count: number }).count,
        1
      );
      assert.equal(
        (database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'growth_event_audits_v12'").get()),
        undefined
      );
      assert.deepEqual(database.pragma("foreign_key_check"), []);
    } finally {
      database.close();
    }
  });
});
