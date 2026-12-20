import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelRequestAuditMigrationV20: CoreMigration = {
  version: 20,
  name: "model_request_delivery_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_request_audits (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        attempt_no INTEGER NOT NULL CHECK(attempt_no >= 0),
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        stream INTEGER NOT NULL CHECK(stream IN (0, 1)),
        message_count INTEGER NOT NULL CHECK(message_count >= 0),
        message_characters INTEGER NOT NULL CHECK(message_characters >= 0),
        message_utf8_bytes INTEGER NOT NULL CHECK(message_utf8_bytes >= 0),
        tool_message_count INTEGER NOT NULL CHECK(tool_message_count >= 0),
        tool_message_characters INTEGER NOT NULL CHECK(tool_message_characters >= 0),
        tool_message_utf8_bytes INTEGER NOT NULL CHECK(tool_message_utf8_bytes >= 0),
        public_page_count INTEGER NOT NULL CHECK(public_page_count >= 0),
        public_page_extracted_characters INTEGER NOT NULL CHECK(public_page_extracted_characters >= 0),
        public_page_extracted_utf8_bytes INTEGER CHECK(public_page_extracted_utf8_bytes IS NULL OR public_page_extracted_utf8_bytes >= 0),
        public_page_extracted_sha256 TEXT,
        public_page_delivered_characters INTEGER NOT NULL CHECK(public_page_delivered_characters >= 0),
        public_page_delivered_utf8_bytes INTEGER NOT NULL CHECK(public_page_delivered_utf8_bytes >= 0),
        public_page_delivered_sha256 TEXT,
        request_body_bytes INTEGER CHECK(request_body_bytes IS NULL OR request_body_bytes >= 0),
        request_body_sha256 TEXT,
        wire_message_count INTEGER CHECK(wire_message_count IS NULL OR wire_message_count >= 0),
        wire_tool_message_count INTEGER CHECK(wire_tool_message_count IS NULL OR wire_tool_message_count >= 0),
        wire_tool_message_characters INTEGER CHECK(wire_tool_message_characters IS NULL OR wire_tool_message_characters >= 0),
        wire_tool_message_utf8_bytes INTEGER CHECK(wire_tool_message_utf8_bytes IS NULL OR wire_tool_message_utf8_bytes >= 0),
        wire_public_page_count INTEGER CHECK(wire_public_page_count IS NULL OR wire_public_page_count >= 0),
        wire_public_page_delivered_characters INTEGER CHECK(wire_public_page_delivered_characters IS NULL OR wire_public_page_delivered_characters >= 0),
        wire_public_page_delivered_utf8_bytes INTEGER CHECK(wire_public_page_delivered_utf8_bytes IS NULL OR wire_public_page_delivered_utf8_bytes >= 0),
        wire_public_page_delivered_sha256 TEXT,
        delivery_integrity_match INTEGER CHECK(delivery_integrity_match IS NULL OR delivery_integrity_match IN (0, 1)),
        dispatch_status TEXT NOT NULL CHECK(dispatch_status IN ('prepared', 'dispatch_attempted', 'http_response_received', 'completed', 'failed', 'indeterminate')),
        http_status INTEGER CHECK(http_status IS NULL OR (http_status >= 100 AND http_status <= 599)),
        provider_response_id TEXT,
        input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
        output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
        total_tokens INTEGER CHECK(total_tokens IS NULL OR total_tokens >= 0),
        error_kind TEXT,
        started_at TEXT NOT NULL,
        dispatched_at TEXT,
        http_response_at TEXT,
        completed_at TEXT,
        UNIQUE(request_id, attempt_no)
      );
      CREATE INDEX model_request_audits_request
        ON model_request_audits(request_id, attempt_no);
      CREATE INDEX model_request_audits_started
        ON model_request_audits(started_at DESC);
    `);
  }
};
