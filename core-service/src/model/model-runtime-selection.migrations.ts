import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelRuntimeSelectionMigrationV15: CoreMigration = {
  version: 15,
  name: "model_runtime_selection",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_runtime_settings (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        provider_id TEXT NOT NULL CHECK(provider_id = 'deepseek'),
        model_id TEXT NOT NULL CHECK(model_id IN ('deepseek-flash', 'deepseek-v4-pro')),
        updated_at TEXT NOT NULL,
        actor_id TEXT NOT NULL
      );

      CREATE TABLE model_runtime_setting_audits (
        id TEXT PRIMARY KEY,
        previous_provider_id TEXT,
        previous_model_id TEXT,
        next_provider_id TEXT NOT NULL,
        next_model_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX model_runtime_setting_audits_created
        ON model_runtime_setting_audits(created_at DESC);
    `);
  }
};
