import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

function applyMemorySchema(database: CoreDatabase): void {
  database.exec(`
    CREATE TABLE memory_items (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      memory_type TEXT NOT NULL CHECK(memory_type IN (
        'personal_fact', 'preference', 'relationship', 'commitment', 'project'
      )),
      status TEXT NOT NULL CHECK(status IN (
        'proposed', 'active', 'superseded', 'retracted'
      )),
      sensitivity TEXT NOT NULL CHECK(sensitivity IN (
        'ordinary', 'personal', 'sensitive', 'secret'
      )),
      sensitive_save_authorized INTEGER NOT NULL DEFAULT 0
        CHECK(sensitive_save_authorized IN (0, 1)),
      current_version_id TEXT,
      valid_from TEXT,
      valid_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_verified_at TEXT,
      expires_at TEXT,
      supersedes_memory_id TEXT,
      CHECK(sensitivity != 'secret'),
      CHECK(sensitivity != 'sensitive' OR sensitive_save_authorized = 1),
      CHECK(valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from),
      UNIQUE(principal_id, id),
      FOREIGN KEY(principal_id, supersedes_memory_id)
        REFERENCES memory_items(principal_id, id) ON DELETE RESTRICT,
      FOREIGN KEY(principal_id, id, current_version_id)
        REFERENCES memory_versions(principal_id, memory_id, id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE INDEX memory_items_principal_status_updated
      ON memory_items(principal_id, status, updated_at DESC);

    CREATE INDEX memory_items_principal_type_status
      ON memory_items(principal_id, memory_type, status);

    CREATE TABLE memory_versions (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL,
      memory_id TEXT NOT NULL,
      version_no INTEGER NOT NULL CHECK(version_no > 0),
      content TEXT NOT NULL CHECK(length(trim(content)) BETWEEN 1 AND 8000),
      subject TEXT,
      predicate TEXT,
      object_json TEXT,
      confirmation_state TEXT NOT NULL CHECK(confirmation_state IN (
        'unconfirmed', 'user_confirmed', 'explicit_remember_request', 'source_verified'
      )),
      confidence REAL CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
      importance INTEGER NOT NULL CHECK(importance BETWEEN 0 AND 100),
      change_reason TEXT NOT NULL CHECK(length(trim(change_reason)) BETWEEN 1 AND 240),
      actor_type TEXT NOT NULL CHECK(length(trim(actor_type)) BETWEEN 1 AND 80),
      actor_id TEXT,
      recorded_at TEXT NOT NULL,
      UNIQUE(principal_id, memory_id, id),
      UNIQUE(principal_id, memory_id, version_no),
      FOREIGN KEY(principal_id, memory_id)
        REFERENCES memory_items(principal_id, id) ON DELETE CASCADE
    );

    CREATE INDEX memory_versions_principal_memory_recorded
      ON memory_versions(principal_id, memory_id, recorded_at DESC);

    CREATE TABLE memory_sources (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL,
      memory_id TEXT NOT NULL,
      source_kind TEXT NOT NULL CHECK(source_kind IN (
        'user_explicit', 'user_remember_request', 'user_correction',
        'assistant_inference', 'system_observation'
      )),
      source_type TEXT NOT NULL CHECK(source_type IN (
        'dialogue_message', 'imported_document', 'public_url', 'core_event'
      )),
      source_ref TEXT NOT NULL CHECK(length(trim(source_ref)) BETWEEN 1 AND 2048),
      source_locator TEXT CHECK(
        source_locator IS NULL OR length(trim(source_locator)) BETWEEN 1 AND 2048
      ),
      source_occurred_at TEXT,
      source_captured_at TEXT NOT NULL,
      extraction_method TEXT NOT NULL CHECK(length(trim(extraction_method)) BETWEEN 1 AND 80),
      validation_status TEXT NOT NULL CHECK(validation_status IN (
        'unverified', 'verified', 'unavailable', 'rejected'
      )),
      created_at TEXT NOT NULL,
      FOREIGN KEY(principal_id, memory_id)
        REFERENCES memory_items(principal_id, id) ON DELETE CASCADE
    );

    CREATE INDEX memory_sources_principal_memory
      ON memory_sources(principal_id, memory_id);

    CREATE INDEX memory_sources_principal_reference
      ON memory_sources(principal_id, source_type, source_ref);

    CREATE TABLE memory_events (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      memory_id TEXT,
      event_type TEXT NOT NULL CHECK(event_type IN (
        'proposed', 'confirmed', 'corrected', 'superseded',
        'retracted', 'deleted', 'suppression_released'
      )),
      actor_type TEXT NOT NULL CHECK(length(trim(actor_type)) BETWEEN 1 AND 80),
      actor_id TEXT,
      reason_code TEXT NOT NULL CHECK(length(trim(reason_code)) BETWEEN 1 AND 80),
      metadata_json TEXT NOT NULL DEFAULT '{}',
      recorded_at TEXT NOT NULL,
      FOREIGN KEY(principal_id, memory_id)
        REFERENCES memory_items(principal_id, id) ON DELETE RESTRICT
    );

    CREATE INDEX memory_events_principal_recorded
      ON memory_events(principal_id, recorded_at DESC);

    CREATE INDEX memory_events_principal_memory
      ON memory_events(principal_id, memory_id, recorded_at DESC);

    CREATE TABLE memory_deletion_tombstones (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      source_type TEXT NOT NULL CHECK(source_type IN (
        'dialogue_message', 'imported_document', 'public_url', 'core_event'
      )),
      source_ref TEXT NOT NULL CHECK(length(trim(source_ref)) BETWEEN 1 AND 2048),
      source_locator TEXT CHECK(
        source_locator IS NULL OR length(trim(source_locator)) BETWEEN 1 AND 2048
      ),
      deleted_at TEXT NOT NULL,
      released_at TEXT,
      release_reason_code TEXT
    );

    CREATE UNIQUE INDEX memory_tombstones_active_source_unique
      ON memory_deletion_tombstones(
        principal_id, source_type, source_ref, COALESCE(source_locator, '')
      )
      WHERE released_at IS NULL;

    CREATE INDEX memory_tombstones_principal_deleted
      ON memory_deletion_tombstones(principal_id, deleted_at DESC);
  `);
}

export const memoryMigrationV4: CoreMigration = {
  version: 4,
  name: "memory_items_versions_sources_events",
  up: applyMemorySchema
};

function applyMemorySearchSchema(database: CoreDatabase): void {
  database.exec("CREATE VIRTUAL TABLE memory_fts USING fts5(principal_id UNINDEXED, memory_id UNINDEXED, content, tokenize='trigram')");
  database.exec("INSERT INTO memory_fts (principal_id, memory_id, content) SELECT i.principal_id, i.id, v.content FROM memory_items i INNER JOIN memory_versions v ON v.principal_id = i.principal_id AND v.memory_id = i.id AND v.id = i.current_version_id WHERE i.status = 'active' AND i.sensitivity IN ('ordinary', 'personal') AND v.confirmation_state IN ('user_confirmed', 'explicit_remember_request', 'source_verified')");
}

export const memorySearchMigrationV5: CoreMigration = {
  version: 5,
  name: "memory_fts5_trigram_search_index",
  up: applyMemorySearchSchema
};


function applyMemoryDeletionLedgerSchema(database: CoreDatabase): void {
  database.exec(`
    CREATE TABLE memory_deletion_ledger_state (
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
      ledger_id TEXT NOT NULL,
      initialized INTEGER NOT NULL CHECK(initialized IN (0, 1)),
      last_sequence INTEGER NOT NULL CHECK(last_sequence >= 0),
      last_hash TEXT NOT NULL CHECK(length(last_hash) = 64),
      updated_at TEXT NOT NULL
    );
  `);
  database.prepare(`
    INSERT INTO memory_deletion_ledger_state (
      singleton_id, ledger_id, initialized, last_sequence, last_hash, updated_at
    ) VALUES (1, 'pending-initialization', 0, 0, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  `).run("0".repeat(64));
}

export const memoryDeletionLedgerMigrationV7: CoreMigration = {
  version: 7,
  name: "memory_independent_deletion_ledger_checkpoint",
  up: applyMemoryDeletionLedgerSchema
};
