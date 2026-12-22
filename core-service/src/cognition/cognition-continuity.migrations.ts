import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

function applyContinuityRuntimeSchema(database: CoreDatabase): void {
  database.exec(`
    CREATE TABLE dialogue_summary_snapshots (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
      source_start_sequence INTEGER NOT NULL CHECK(source_start_sequence > 0),
      source_end_sequence INTEGER NOT NULL CHECK(source_end_sequence >= source_start_sequence),
      source_message_count INTEGER NOT NULL CHECK(source_message_count > 0),
      source_sha256 TEXT NOT NULL CHECK(length(source_sha256) = 64),
      policy_version INTEGER NOT NULL CHECK(policy_version > 0),
      summary_text TEXT NOT NULL CHECK(length(trim(summary_text)) BETWEEN 1 AND 12000),
      status TEXT NOT NULL CHECK(status IN ('active', 'stale')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX dialogue_summary_principal_conversation
      ON dialogue_summary_snapshots(principal_id, conversation_id, status, source_end_sequence DESC);

    CREATE TABLE project_state_snapshots (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
      snapshot_json TEXT NOT NULL CHECK(length(snapshot_json) <= 24000),
      source_refs_json TEXT NOT NULL CHECK(length(source_refs_json) <= 8000),
      source_sha256 TEXT NOT NULL CHECK(length(source_sha256) = 64),
      policy_version INTEGER NOT NULL CHECK(policy_version > 0),
      status TEXT NOT NULL CHECK(status IN ('active', 'stale')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX project_state_snapshot_principal_conversation
      ON project_state_snapshots(principal_id, conversation_id, status, updated_at DESC);

    ALTER TABLE model_invocations ADD COLUMN dialogue_summary_id TEXT;
    ALTER TABLE model_invocations ADD COLUMN project_state_snapshot_id TEXT;
  `);
}

export const cognitionContinuityRuntimeMigrationV24: CoreMigration = {
  version: 24,
  name: "cognition_dialogue_summary_and_project_state_snapshots",
  up: applyContinuityRuntimeSchema
};
