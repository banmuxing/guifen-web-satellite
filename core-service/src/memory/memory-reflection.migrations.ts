import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const memoryReflectionMigrationV27: CoreMigration = {
  version: 27,
  name: "memory_reflection_runs_settings_and_candidate_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE memory_reflection_settings (
        principal_id TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE RESTRICT,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0, 1)),
        paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0, 1)),
        interval_turns INTEGER NOT NULL DEFAULT 20 CHECK(interval_turns BETWEEN 5 AND 500),
        max_candidates INTEGER NOT NULL DEFAULT 3 CHECK(max_candidates BETWEEN 1 AND 5),
        max_input_chars INTEGER NOT NULL DEFAULT 8000 CHECK(max_input_chars BETWEEN 1000 AND 12000),
        daily_token_budget INTEGER NOT NULL DEFAULT 16384 CHECK(daily_token_budget BETWEEN 1024 AND 50000),
        updated_at TEXT NOT NULL,
        updated_by TEXT
      );

      CREATE TABLE memory_reflection_runs (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
        source_start_sequence INTEGER NOT NULL CHECK(source_start_sequence > 0),
        source_end_sequence INTEGER NOT NULL CHECK(source_end_sequence >= source_start_sequence),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        policy_version INTEGER NOT NULL CHECK(policy_version > 0),
        trigger TEXT NOT NULL CHECK(trigger IN ('automatic', 'manual')),
        status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'completed', 'failed', 'paused', 'indeterminate')),
        idempotency_key TEXT NOT NULL UNIQUE,
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
        input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
        output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
        candidate_count INTEGER NOT NULL DEFAULT 0 CHECK(candidate_count >= 0),
        duplicate_count INTEGER NOT NULL DEFAULT 0 CHECK(duplicate_count >= 0),
        skipped_count INTEGER NOT NULL DEFAULT 0 CHECK(skipped_count >= 0),
        error_code TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        UNIQUE(id, principal_id)
      );

      CREATE INDEX memory_reflection_runs_principal_created
        ON memory_reflection_runs(principal_id, created_at DESC);
      CREATE INDEX memory_reflection_runs_conversation_range
        ON memory_reflection_runs(principal_id, conversation_id, source_end_sequence DESC);
      CREATE INDEX memory_reflection_runs_pending
        ON memory_reflection_runs(status, created_at);

      CREATE TABLE memory_reflection_run_items (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        candidate_key_sha256 TEXT NOT NULL CHECK(length(candidate_key_sha256) = 64),
        memory_id TEXT,
        outcome TEXT NOT NULL CHECK(outcome IN (
          'proposed', 'potential_conflict', 'duplicate',
          'rejected_sensitive', 'rejected_invalid', 'source_unavailable'
        )),
        source_message_ids_json TEXT NOT NULL CHECK(json_valid(source_message_ids_json)),
        related_memory_ids_json TEXT NOT NULL CHECK(json_valid(related_memory_ids_json)),
        reason_code TEXT NOT NULL CHECK(length(reason_code) BETWEEN 1 AND 80),
        explanation TEXT NOT NULL DEFAULT '' CHECK(length(explanation) <= 500),
        created_at TEXT NOT NULL,
        UNIQUE(run_id, candidate_key_sha256),
        FOREIGN KEY(run_id, principal_id)
          REFERENCES memory_reflection_runs(id, principal_id) ON DELETE RESTRICT,
        FOREIGN KEY(principal_id, memory_id)
          REFERENCES memory_items(principal_id, id) ON DELETE RESTRICT
      );

      CREATE INDEX memory_reflection_items_run_created
        ON memory_reflection_run_items(run_id, created_at);

      CREATE TABLE memory_reflection_events (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        event_type TEXT NOT NULL CHECK(length(event_type) BETWEEN 1 AND 80),
        actor_type TEXT NOT NULL CHECK(actor_type IN ('user', 'system')),
        actor_id TEXT,
        metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)),
        created_at TEXT NOT NULL,
        FOREIGN KEY(run_id, principal_id)
          REFERENCES memory_reflection_runs(id, principal_id) ON DELETE RESTRICT
      );

      CREATE INDEX memory_reflection_events_principal_created
        ON memory_reflection_events(principal_id, created_at DESC);

      CREATE TRIGGER memory_reflection_run_items_no_update
      BEFORE UPDATE ON memory_reflection_run_items
      BEGIN SELECT RAISE(ABORT, 'memory reflection run items are append-only'); END;

      CREATE TRIGGER memory_reflection_run_items_no_delete
      BEFORE DELETE ON memory_reflection_run_items
      BEGIN SELECT RAISE(ABORT, 'memory reflection run items are append-only'); END;

      CREATE TRIGGER memory_reflection_events_no_update
      BEFORE UPDATE ON memory_reflection_events
      BEGIN SELECT RAISE(ABORT, 'memory reflection events are append-only'); END;

      CREATE TRIGGER memory_reflection_events_no_delete
      BEFORE DELETE ON memory_reflection_events
      BEGIN SELECT RAISE(ABORT, 'memory reflection events are append-only'); END;
    `);
  }
};
