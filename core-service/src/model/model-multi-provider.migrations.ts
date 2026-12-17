import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelMultiProviderMigrationV17: CoreMigration = {
  version: 17,
  name: "model_multi_provider_selection",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_runtime_settings_v17 (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        provider_id TEXT NOT NULL CHECK(provider_id IN ('deepseek', 'openai', 'gemini')),
        model_id TEXT NOT NULL CHECK(model_id IN ('deepseek-flash', 'deepseek-v4-pro', 'gpt-5.4-mini', 'gemini-3.8-flash')),
        updated_at TEXT NOT NULL,
        actor_id TEXT NOT NULL
      );
      INSERT INTO model_runtime_settings_v17 (singleton_id, provider_id, model_id, updated_at, actor_id)
      SELECT singleton_id, provider_id, model_id, updated_at, actor_id FROM model_runtime_settings;
      DROP TABLE model_runtime_settings;
      ALTER TABLE model_runtime_settings_v17 RENAME TO model_runtime_settings;

      CREATE TABLE model_runtime_setting_audits_v17 (
        id TEXT PRIMARY KEY,
        previous_provider_id TEXT,
        previous_model_id TEXT,
        next_provider_id TEXT NOT NULL CHECK(next_provider_id IN ('deepseek', 'openai', 'gemini')),
        next_model_id TEXT NOT NULL CHECK(next_model_id IN ('deepseek-flash', 'deepseek-v4-pro', 'gpt-5.4-mini', 'gemini-3.8-flash')),
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO model_runtime_setting_audits_v17
        (id, previous_provider_id, previous_model_id, next_provider_id, next_model_id, actor_id, created_at)
      SELECT id, previous_provider_id, previous_model_id, next_provider_id, next_model_id, actor_id, created_at
      FROM model_runtime_setting_audits;
      DROP TABLE model_runtime_setting_audits;
      ALTER TABLE model_runtime_setting_audits_v17 RENAME TO model_runtime_setting_audits;
      CREATE INDEX model_runtime_setting_audits_created ON model_runtime_setting_audits(created_at DESC);
    `);
  }
};
