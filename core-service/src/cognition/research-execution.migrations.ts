import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const researchToolExecutionMigrationV18: CoreMigration = {
  version: 18,
  name: "research_tool_execution_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE research_tool_executions (
        id TEXT PRIMARY KEY,
        invocation_id TEXT NOT NULL,
        sequence_no INTEGER NOT NULL CHECK(sequence_no >= 0),
        tool_id TEXT NOT NULL CHECK(tool_id IN ('web_search', 'read_public_page', 'read_github_releases')),
        input_sha256 TEXT NOT NULL,
        target_url TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending', 'succeeded', 'failed', 'indeterminate')),
        reused INTEGER NOT NULL DEFAULT 0 CHECK(reused IN (0, 1)),
        started_at TEXT NOT NULL,
        completed_at TEXT,
        duration_ms INTEGER CHECK(duration_ms IS NULL OR duration_ms >= 0),
        error_code TEXT,
        result_sha256 TEXT,
        result_summary_json TEXT,
        UNIQUE(invocation_id, sequence_no)
      );
      CREATE INDEX research_tool_executions_request
        ON research_tool_executions(invocation_id, sequence_no);
      CREATE INDEX research_tool_executions_started
        ON research_tool_executions(started_at DESC);
    `);
  }
};
