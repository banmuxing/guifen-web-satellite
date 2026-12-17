import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

/**
 * Enforces tenant ownership between a growth event and its audit records.
 * Existing mismatched rows abort the migration instead of being reassigned.
 */
export const growthAuditPrincipalScopeMigrationV13: CoreMigration = {
  version: 13,
  name: "growth_event_audits_principal_scoped_foreign_key",
  up(database: CoreDatabase): void {
    const mismatches = database.prepare(`
      SELECT COUNT(*) AS count
      FROM growth_event_audits AS audit
      INNER JOIN growth_events AS event
        ON event.id = audit.growth_event_id
      WHERE event.principal_id <> audit.principal_id
    `).get() as { count: number };

    if (mismatches.count > 0) {
      throw new Error("CORE_GROWTH_AUDIT_PRINCIPAL_MISMATCH");
    }

    database.exec(`
      CREATE UNIQUE INDEX growth_events_principal_id_unique
        ON growth_events(principal_id, id);

      ALTER TABLE growth_event_audits
        RENAME TO growth_event_audits_v12;

      DROP INDEX growth_event_audits_event_recorded;

      CREATE TABLE growth_event_audits (
        id TEXT PRIMARY KEY,
        growth_event_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN ('created', 'verified')),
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
      FROM growth_event_audits_v12;

      DROP TABLE growth_event_audits_v12;

      CREATE INDEX growth_event_audits_event_recorded
        ON growth_event_audits(growth_event_id, recorded_at, id);
    `);
  }
};
