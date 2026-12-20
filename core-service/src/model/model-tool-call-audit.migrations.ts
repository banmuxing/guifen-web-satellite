import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelToolCallAuditMigrationV22: CoreMigration = {
  version: 22,
  name: "model_tool_call_pipeline_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE model_request_audits ADD COLUMN offered_tool_names_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits ADD COLUMN native_web_search_enabled INTEGER NOT NULL DEFAULT 0 CHECK(native_web_search_enabled IN (0, 1));
      ALTER TABLE model_request_audits ADD COLUMN wire_tool_names_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits ADD COLUMN wire_native_web_search_enabled INTEGER NOT NULL DEFAULT 0 CHECK(wire_native_web_search_enabled IN (0, 1));
      ALTER TABLE model_request_audits ADD COLUMN wire_tool_choice TEXT;
      ALTER TABLE model_request_audits ADD COLUMN response_finish_reason TEXT;
      ALTER TABLE model_request_audits ADD COLUMN response_tool_call_count INTEGER CHECK(response_tool_call_count IS NULL OR response_tool_call_count >= 0);
      ALTER TABLE model_request_audits ADD COLUMN response_tool_names_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits ADD COLUMN provider_native_tool_calls_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits ADD COLUMN response_citation_count INTEGER CHECK(response_citation_count IS NULL OR response_citation_count >= 0);
      ALTER TABLE model_request_audits ADD COLUMN response_research_source_count INTEGER CHECK(response_research_source_count IS NULL OR response_research_source_count >= 0);
      ALTER TABLE model_request_audits ADD COLUMN error_code TEXT;
    `);
  }
};
