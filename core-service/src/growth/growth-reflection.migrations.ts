import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

/** Durable, manually triggered model analysis of verified automatic experiences. */
export const growthReflectionMigrationV34: CoreMigration = {
  version: 34,
  name: "growth_reflection_runs_and_candidate_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE growth_reflection_runs (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        policy_version INTEGER NOT NULL CHECK(policy_version > 0),
        status TEXT NOT NULL CHECK(status IN ('running', 'completed', 'failed', 'indeterminate')),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
        output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
        candidate_count INTEGER NOT NULL DEFAULT 0 CHECK(candidate_count >= 0),
        error_code TEXT,
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        UNIQUE(principal_id, id)
      );
      CREATE INDEX growth_reflection_runs_principal_created
        ON growth_reflection_runs(principal_id, created_at DESC, id);

      CREATE TABLE growth_reflection_run_events (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        growth_event_id TEXT NOT NULL,
        event_hash TEXT NOT NULL CHECK(length(event_hash) = 64),
        created_at TEXT NOT NULL,
        UNIQUE(principal_id, growth_event_id),
        FOREIGN KEY(principal_id, run_id)
          REFERENCES growth_reflection_runs(principal_id, id) ON DELETE RESTRICT,
        FOREIGN KEY(principal_id, growth_event_id)
          REFERENCES growth_events(principal_id, id) ON DELETE RESTRICT
      );
      CREATE INDEX growth_reflection_run_events_run
        ON growth_reflection_run_events(principal_id, run_id, created_at);

      CREATE TABLE growth_reflection_items (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        candidate_key_sha256 TEXT NOT NULL CHECK(length(candidate_key_sha256) = 64),
        memory_id TEXT,
        outcome TEXT NOT NULL CHECK(outcome IN (
          'proposed', 'potential_conflict', 'duplicate',
          'rejected_invalid', 'rejected_sensitive'
        )),
        source_event_ids_json TEXT NOT NULL CHECK(json_valid(source_event_ids_json)),
        reason_code TEXT NOT NULL,
        explanation TEXT NOT NULL CHECK(length(explanation) <= 1000),
        recorded_at TEXT NOT NULL,
        UNIQUE(principal_id, run_id, candidate_key_sha256),
        FOREIGN KEY(principal_id, run_id)
          REFERENCES growth_reflection_runs(principal_id, id) ON DELETE RESTRICT
      );
      CREATE INDEX growth_reflection_items_run
        ON growth_reflection_items(principal_id, run_id, recorded_at, id);
    `);
  }
};
