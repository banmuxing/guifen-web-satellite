import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

function applyDeviceSchema(database: CoreDatabase): void {
  database.exec(`
    CREATE TABLE device_pairing_codes (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash) = 64),
      device_name TEXT NOT NULL CHECK(length(trim(device_name)) BETWEEN 1 AND 80),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_by TEXT NOT NULL CHECK(length(trim(created_by)) BETWEEN 1 AND 80)
    );

    CREATE INDEX device_pairing_codes_principal_expiry
      ON device_pairing_codes(principal_id, expires_at DESC);

    CREATE TABLE device_tokens (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      device_name TEXT NOT NULL CHECK(length(trim(device_name)) BETWEEN 1 AND 80),
      token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash) = 64),
      scopes_json TEXT NOT NULL CHECK(json_valid(scopes_json)),
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      UNIQUE(principal_id, id)
    );

    CREATE INDEX device_tokens_principal_created
      ON device_tokens(principal_id, created_at DESC);

    CREATE INDEX device_tokens_active
      ON device_tokens(principal_id, revoked_at, expires_at);

    CREATE TABLE device_events (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      device_id TEXT,
      event_type TEXT NOT NULL CHECK(event_type IN (
        'principal_created', 'pairing_code_created', 'paired', 'revoked', 'expired'
      )),
      actor_type TEXT NOT NULL CHECK(length(trim(actor_type)) BETWEEN 1 AND 80),
      actor_id TEXT,
      reason_code TEXT NOT NULL CHECK(length(trim(reason_code)) BETWEEN 1 AND 80),
      metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
      recorded_at TEXT NOT NULL,
      FOREIGN KEY(principal_id, device_id)
        REFERENCES device_tokens(principal_id, id) ON DELETE RESTRICT
    );

    CREATE INDEX device_events_principal_recorded
      ON device_events(principal_id, recorded_at DESC);

    CREATE INDEX device_events_device_recorded
      ON device_events(principal_id, device_id, recorded_at DESC);
  `);
}

export const deviceMigrationV8: CoreMigration = {
  version: 8,
  name: "device_pairing_tokens_and_audit",
  up: applyDeviceSchema
};


/**
 * Stores the exact permission set granted by a one-time pairing code.
 * Existing pairing codes remain dialogue-only; memory access is opt-in.
 */
export const deviceMemoryScopesMigrationV9: CoreMigration = {
  version: 9,
  name: "device_pairing_memory_scopes",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE device_pairing_codes
      ADD COLUMN scopes_json TEXT NOT NULL
      DEFAULT '["dialogue:read","dialogue:write"]'
      CHECK(json_valid(scopes_json));
    `);
  }
};


/**
 * Adds optional, client-declared terminal metadata. Legacy rows intentionally
 * remain NULL and the lookup index is non-unique; active uniqueness is checked
 * transactionally by DeviceService using the current expiry timestamp.
 */
export const deviceTerminalIdentityMigrationV10: CoreMigration = {
  version: 10,
  name: "device_terminal_identity_metadata",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE device_tokens
        ADD COLUMN terminal_id TEXT;
      ALTER TABLE device_tokens
        ADD COLUMN protocol_version INTEGER;
      ALTER TABLE device_tokens
        ADD COLUMN terminal_type TEXT;
      ALTER TABLE device_tokens
        ADD COLUMN platform TEXT;
      ALTER TABLE device_tokens
        ADD COLUMN client_version TEXT;
      ALTER TABLE device_tokens
        ADD COLUMN capabilities_json TEXT
        CHECK(capabilities_json IS NULL OR json_valid(capabilities_json));

      CREATE INDEX device_tokens_principal_terminal_active
        ON device_tokens(principal_id, terminal_id, revoked_at, expires_at);
    `);
  }
};
