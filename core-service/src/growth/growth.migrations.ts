import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

/**
 * Adds a provenance ledger for Guifen's own experiences/preferences and
 * extends Memory source semantics without rewriting existing source records.
 * New agent-origin sources remain unverified until a human/admin verifies the
 * referenced growth event.
 */
export const growthProvenanceMigrationV12: CoreMigration = {
  version: 12,
  name: "growth_events_and_agent_memory_provenance",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE growth_events (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        event_type TEXT NOT NULL CHECK(event_type IN (
          'experience_recorded',
          'preference_formed',
          'preference_changed',
          'viewpoint_changed',
          'interest_explored',
          'activity_completed'
        )),
        subject TEXT NOT NULL CHECK(length(trim(subject)) BETWEEN 1 AND 200),
        summary TEXT NOT NULL CHECK(length(trim(summary)) BETWEEN 1 AND 2000),
        details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
        evidence_kind TEXT NOT NULL CHECK(evidence_kind IN (
          'dialogue_message', 'model_invocation', 'device_event',
          'external_record', 'user_confirmation'
        )),
        evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 1 AND 2048),
        evidence_locator TEXT CHECK(evidence_locator IS NULL OR length(trim(evidence_locator)) BETWEEN 1 AND 2048),
        verification_status TEXT NOT NULL DEFAULT 'unverified'
          CHECK(verification_status IN ('unverified', 'user_confirmed', 'system_verified')),
        verified_by TEXT,
        verified_at TEXT,
        actor_type TEXT NOT NULL CHECK(actor_type IN ('user', 'agent', 'system')),
        actor_id TEXT,
        occurred_at TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        CHECK(
          (verification_status = 'unverified' AND verified_by IS NULL AND verified_at IS NULL)
          OR
          (verification_status != 'unverified' AND verified_by IS NOT NULL AND verified_at IS NOT NULL)
        )
      );

      CREATE TABLE growth_event_audits (
        id TEXT PRIMARY KEY,
        growth_event_id TEXT NOT NULL REFERENCES growth_events(id) ON DELETE RESTRICT,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        action TEXT NOT NULL CHECK(action IN ('created', 'verified')),
        actor_type TEXT NOT NULL CHECK(actor_type IN ('user', 'agent', 'system')),
        actor_id TEXT,
        summary TEXT NOT NULL CHECK(length(trim(summary)) BETWEEN 1 AND 1000),
        recorded_at TEXT NOT NULL
      );
      CREATE INDEX growth_event_audits_event_recorded
        ON growth_event_audits(growth_event_id, recorded_at, id);

      CREATE INDEX growth_events_principal_occurred
        ON growth_events(principal_id, occurred_at DESC, id);
      CREATE INDEX growth_events_principal_type
        ON growth_events(principal_id, event_type, verification_status);

      ALTER TABLE memory_sources RENAME TO memory_sources_v11;

      CREATE TABLE memory_sources (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        source_kind TEXT NOT NULL CHECK(source_kind IN (
          'user_explicit', 'user_remember_request', 'user_correction',
          'assistant_inference', 'system_observation',
          'agent_experience', 'agent_preference', 'agent_viewpoint'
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
          REFERENCES memory_items(principal_id, id) ON DELETE CASCADE,
        CHECK(
          (source_kind = 'agent_experience' AND source_type = 'core_event')
          OR (source_kind = 'agent_preference' AND source_type = 'core_event')
          OR (source_kind = 'agent_viewpoint' AND source_type = 'core_event')
          OR source_kind NOT IN ('agent_experience', 'agent_preference', 'agent_viewpoint')
        )
      );

      INSERT INTO memory_sources (
        id, principal_id, memory_id, source_kind, source_type, source_ref,
        source_locator, source_occurred_at, source_captured_at,
        extraction_method, validation_status, created_at
      )
      SELECT
        id, principal_id, memory_id, source_kind, source_type, source_ref,
        source_locator, source_occurred_at, source_captured_at,
        extraction_method, validation_status, created_at
      FROM memory_sources_v11;

      DROP TABLE memory_sources_v11;

      CREATE INDEX memory_sources_principal_memory
        ON memory_sources(principal_id, memory_id);
      CREATE INDEX memory_sources_principal_reference
        ON memory_sources(principal_id, source_type, source_ref);
    `);
  }
};
