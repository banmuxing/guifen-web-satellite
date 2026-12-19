import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const dialogueDeliveryDispositionMigrationV19: CoreMigration = {
  version: 19,
  name: "dialogue_delivery_dispositions",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE dialogue_delivery_dispositions (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        turn_id TEXT NOT NULL REFERENCES dialogue_turns(id) ON DELETE RESTRICT,
        action TEXT NOT NULL CHECK(action IN ('abandon_delivery')),
        reason TEXT CHECK(reason IS NULL OR length(reason) <= 500),
        actor_device_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(principal_id, turn_id)
      );
      CREATE INDEX dialogue_delivery_dispositions_principal_created
        ON dialogue_delivery_dispositions(principal_id, created_at DESC);
    `);
  }
};
