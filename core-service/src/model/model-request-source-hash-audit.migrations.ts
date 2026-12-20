import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelRequestSourceHashAuditMigrationV21: CoreMigration = {
  version: 21,
  name: "model_request_per_source_hash_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE model_request_audits
        ADD COLUMN public_page_source_hashes_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE model_request_audits
        ADD COLUMN wire_public_page_source_hashes_json TEXT NOT NULL DEFAULT '[]';
    `);
  }
};
