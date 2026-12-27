import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

/**
 * Extends the Growth ledger with automatic, idempotent experience provenance
 * and explicit links from verified events to proposed/applied agent memories.
 * Existing events remain manual and retain their original verification state.
 */
export const growthExperienceLedgerMigrationV33: CoreMigration = {
  version: 33,
  name: "growth_experience_provenance_and_memory_links",
  up(database: CoreDatabase): void {
    database.exec(`
      DROP INDEX growth_event_audits_event_recorded;
      DROP INDEX growth_events_principal_occurred;
      DROP INDEX growth_events_principal_type;
      DROP INDEX growth_events_principal_id_unique;

      ALTER TABLE growth_event_audits RENAME TO growth_event_audits_v32;
      ALTER TABLE growth_events RENAME TO growth_events_v32;

      CREATE TABLE growth_events (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        event_type TEXT NOT NULL CHECK(event_type IN (
          'experience_recorded', 'preference_formed', 'preference_changed',
          'viewpoint_changed', 'interest_explored', 'activity_completed'
        )),
        subject TEXT NOT NULL CHECK(length(trim(subject)) BETWEEN 1 AND 200),
        summary TEXT NOT NULL CHECK(length(trim(summary)) BETWEEN 1 AND 2000),
        details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
        evidence_kind TEXT NOT NULL CHECK(evidence_kind IN (
          'dialogue_message', 'model_invocation', 'device_event',
          'external_record', 'user_confirmation',
          'research_tool_execution', 'memory_event'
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
        origin TEXT NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual', 'automatic')),
        CHECK(
          (verification_status = 'unverified' AND verified_by IS NULL AND verified_at IS NULL)
          OR
          (verification_status != 'unverified' AND verified_by IS NOT NULL AND verified_at IS NOT NULL)
        )
      );

      CREATE UNIQUE INDEX growth_events_principal_id_unique
        ON growth_events(principal_id, id);
      CREATE INDEX growth_events_principal_occurred
        ON growth_events(principal_id, occurred_at DESC, id);
      CREATE INDEX growth_events_principal_type
        ON growth_events(principal_id, event_type, verification_status);
      CREATE UNIQUE INDEX growth_events_automatic_source_unique
        ON growth_events(principal_id, evidence_kind, evidence_ref, event_type)
        WHERE origin = 'automatic';

      INSERT INTO growth_events (
        id, principal_id, event_type, subject, summary, details_json,
        evidence_kind, evidence_ref, evidence_locator, verification_status,
        verified_by, verified_at, actor_type, actor_id, occurred_at, recorded_at, origin
      )
      SELECT
        id, principal_id, event_type, subject, summary, details_json,
        evidence_kind, evidence_ref, evidence_locator, verification_status,
        verified_by, verified_at, actor_type, actor_id, occurred_at, recorded_at, 'manual'
      FROM growth_events_v32;

      CREATE TABLE growth_event_audits (
        id TEXT PRIMARY KEY,
        growth_event_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN (
          'created', 'verified', 'memory_proposed', 'memory_confirmed',
          'memory_retracted', 'memory_deleted', 'evidence_invalidated'
        )),
        actor_type TEXT NOT NULL CHECK(actor_type IN ('user', 'agent', 'system')),
        actor_id TEXT,
        summary TEXT NOT NULL CHECK(length(trim(summary)) BETWEEN 1 AND 1000),
        recorded_at TEXT NOT NULL,
        FOREIGN KEY(principal_id, growth_event_id)
          REFERENCES growth_events(principal_id, id) ON DELETE RESTRICT
      );

      INSERT INTO growth_event_audits (
        id, growth_event_id, principal_id, action,
        actor_type, actor_id, summary, recorded_at
      )
      SELECT
        id, growth_event_id, principal_id, action,
        actor_type, actor_id, summary, recorded_at
      FROM growth_event_audits_v32;

      DROP TABLE growth_event_audits_v32;
      DROP TABLE growth_events_v32;

      CREATE INDEX growth_event_audits_event_recorded
        ON growth_event_audits(growth_event_id, recorded_at, id);

      CREATE TABLE growth_event_memory_links (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL,
        growth_event_id TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('proposed', 'active', 'retracted', 'deleted')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(principal_id, growth_event_id),
        FOREIGN KEY(principal_id, growth_event_id)
          REFERENCES growth_events(principal_id, id) ON DELETE RESTRICT
      );
      CREATE INDEX growth_event_memory_links_principal_status
        ON growth_event_memory_links(principal_id, status, updated_at DESC);
      CREATE INDEX growth_event_memory_links_memory
        ON growth_event_memory_links(principal_id, memory_id);
    `);
  }
};
