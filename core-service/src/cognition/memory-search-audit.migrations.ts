import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";
function applyMemorySearchAuditAndConversationTitles(database: CoreDatabase): void {
  database.exec(`
    ALTER TABLE conversations ADD COLUMN title_locked INTEGER NOT NULL DEFAULT 0 CHECK(title_locked IN (0, 1));
    CREATE TABLE memory_search_executions (
      id TEXT PRIMARY KEY, principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      turn_id TEXT NOT NULL UNIQUE REFERENCES dialogue_turns(id) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK(status IN ('executed', 'skipped', 'failed')),
      query_sha256 TEXT CHECK(query_sha256 IS NULL OR length(query_sha256) = 64),
      query_characters INTEGER NOT NULL CHECK(query_characters >= 0),
      result_count INTEGER CHECK(result_count IS NULL OR result_count >= 0),
      memory_refs_json TEXT NOT NULL DEFAULT '[]', error_code TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX memory_search_executions_principal_created ON memory_search_executions(principal_id, created_at DESC);
  `);
}
export const memorySearchAuditMigrationV23: CoreMigration = {
  version: 23, name: "memory_search_execution_audit_and_conversation_title_lock",
  up: applyMemorySearchAuditAndConversationTitles
};
