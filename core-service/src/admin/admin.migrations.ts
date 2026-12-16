import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

/**
 * Core's LAN-only management account. Password material is scrypt-hashed;
 * browser sessions are deliberately ephemeral and disappear on restart.
 */
export const coreAdminMigrationV11: CoreMigration = {
  version: 11,
  name: "core_lan_admin_credentials",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE core_admin_credentials (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }
};
