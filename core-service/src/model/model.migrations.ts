import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

/**
 * Stores provider metadata and encrypted credentials only.
 * Plaintext provider secrets are never represented in this schema.
 */
export const modelCredentialMigrationV14: CoreMigration = {
  version: 14,
  name: "model_provider_credential_vault",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_provider_configs (
        provider_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE model_credentials (
        provider_id TEXT PRIMARY KEY
          REFERENCES model_provider_configs(provider_id) ON DELETE RESTRICT,
        credential_id TEXT NOT NULL UNIQUE,
        key_version INTEGER NOT NULL CHECK(key_version = 1),
        algorithm TEXT NOT NULL CHECK(algorithm = 'aes-256-gcm'),
        nonce TEXT NOT NULL,
        auth_tag TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE model_credential_audits (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        credential_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN ('created', 'replaced', 'deleted')),
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX model_credential_audits_provider_created
        ON model_credential_audits(provider_id, created_at DESC);
    `);
  }
};
