import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { coreMigrations } from "../src/database.js";
import { runMigrations } from "../src/migrations.js";

test("v33 preserves existing Growth events and audits while adding automatic provenance", () => {
  const database = new Database(":memory:");
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  try {
    runMigrations(database, coreMigrations.slice(0, -2));
    const now = new Date().toISOString();
    database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("growth-v32-principal", now);
    database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, actor_type, actor_id, occurred_at, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run("legacy-growth-event", "growth-v32-principal", "experience_recorded", "旧经历", "迁移前已存在的成长事件。", "user_confirmation", "legacy-confirmation", "unverified", "agent", "guifen", now, now);
    database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'created', 'user', ?, ?, ?)")
      .run("legacy-growth-audit", "legacy-growth-event", "growth-v32-principal", "lan-admin", "迁移前审计记录。", now);

    runMigrations(database, coreMigrations.slice(0, -1));

    const event = database.prepare("SELECT principal_id, subject, summary, evidence_kind, evidence_ref, verification_status, origin FROM growth_events WHERE id = ?")
      .get("legacy-growth-event") as {
        principal_id: string; subject: string; summary: string; evidence_kind: string;
        evidence_ref: string; verification_status: string; origin: string;
      };
    assert.deepEqual(event, {
      principal_id: "growth-v32-principal", subject: "旧经历",
      summary: "迁移前已存在的成长事件。", evidence_kind: "user_confirmation",
      evidence_ref: "legacy-confirmation", verification_status: "unverified", origin: "manual"
    });
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits WHERE id = ? AND growth_event_id = ?")
      .get("legacy-growth-audit", "legacy-growth-event") as { count: number }).count, 1);
    assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='growth_event_memory_links'").get());
    assert.deepEqual(database.pragma("foreign_key_check"), []);
  } finally {
    database.close();
  }
});
