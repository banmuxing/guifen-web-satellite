import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelRequestContextManifestMigrationV32: CoreMigration = {
  version: 32,
  name: "model_request_wire_context_manifest",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE model_request_audits
        ADD COLUMN wire_context_manifest_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits
        ADD COLUMN wire_context_manifest_sha256 TEXT;
      ALTER TABLE model_request_audits
        ADD COLUMN wire_context_memory_refs_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits
        ADD COLUMN wire_context_manifest_version INTEGER NOT NULL DEFAULT 1;
    `);
  }
};
