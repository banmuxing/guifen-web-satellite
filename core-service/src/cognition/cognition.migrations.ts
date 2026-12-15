import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

function applyCognitionSchema(database: CoreDatabase): void {
  database.exec(`
    CREATE TABLE model_invocations (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
      turn_id TEXT NOT NULL UNIQUE REFERENCES dialogue_turns(id) ON DELETE RESTRICT,
      request_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'completed', 'failed', 'indeterminate')),
      provider TEXT,
      model TEXT,
      provider_response_id TEXT,
      input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
      output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
      total_tokens INTEGER CHECK(total_tokens IS NULL OR total_tokens >= 0),
      cache_hit_input_tokens INTEGER CHECK(cache_hit_input_tokens IS NULL OR cache_hit_input_tokens >= 0),
      cache_miss_input_tokens INTEGER CHECK(cache_miss_input_tokens IS NULL OR cache_miss_input_tokens >= 0),
      reasoning_tokens INTEGER CHECK(reasoning_tokens IS NULL OR reasoning_tokens >= 0),
      duration_ms INTEGER CHECK(duration_ms IS NULL OR duration_ms >= 0),
      error_kind TEXT,
      error_code TEXT,
      identity_version INTEGER NOT NULL CHECK(identity_version > 0),
      identity_content_hash TEXT NOT NULL,
      projection_version INTEGER NOT NULL CHECK(projection_version > 0),
      projection_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      completed_at TEXT,
      UNIQUE(principal_id, request_id)
    );

    CREATE INDEX model_invocations_principal_created
      ON model_invocations(principal_id, created_at DESC);

    CREATE INDEX model_invocations_conversation_created
      ON model_invocations(conversation_id, created_at DESC);
  `);
}

export const cognitionMigrationV3: CoreMigration = {
  version: 3,
  name: "cognition_model_invocation_usage_ledger",
  up: applyCognitionSchema
};


function applyCognitionMemoryContextSchema(database: CoreDatabase): void {
  database.exec("ALTER TABLE model_invocations ADD COLUMN memory_context_refs_json TEXT NOT NULL DEFAULT '[]'");
  database.exec("ALTER TABLE model_invocations ADD COLUMN memory_context_policy_version INTEGER NOT NULL DEFAULT 0 CHECK(memory_context_policy_version >= 0)");
}

export const cognitionMemoryContextMigrationV6: CoreMigration = {
  version: 6,
  name: "cognition_memory_context_audit",
  up: applyCognitionMemoryContextSchema
};
