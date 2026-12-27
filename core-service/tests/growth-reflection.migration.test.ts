import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { coreMigrations } from "../src/database.js";
import { runMigrations } from "../src/migrations.js";

test("v34 adds isolated Growth Reflection run, event reservation, and candidate audit tables", () => {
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
    runMigrations(database, coreMigrations.slice(0, -1));
    const now = new Date().toISOString();
    database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("growth-reflection-principal", now);
    database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, verified_by, verified_at, actor_type, actor_id, occurred_at, recorded_at, origin) VALUES (?, ?, 'experience_recorded', ?, ?, 'model_invocation', ?, 'system_verified', 'core-growth-verifier-v1', ?, 'system', 'guifen-core', ?, ?, 'automatic')")
      .run("growth-reflection-event", "growth-reflection-principal", "模型调用异常", "模型调用以 failed 结束。", "invocation-1", now, now, now);
    runMigrations(database, coreMigrations);

    const latest = database.prepare("SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 1")
      .get() as { version: number; name: string };
    assert.deepEqual(latest, { version: 34, name: "growth_reflection_runs_and_candidate_audit" });
    for (const table of ["growth_reflection_runs", "growth_reflection_run_events", "growth_reflection_items"]) {
      assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
    }
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM growth_events WHERE id = ?")
      .get("growth-reflection-event") as {count:number}).count, 1);
    assert.deepEqual(database.pragma("foreign_key_check"), []);
  } finally {
    database.close();
  }
});
