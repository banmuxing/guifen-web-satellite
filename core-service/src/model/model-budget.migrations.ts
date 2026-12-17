import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelBudgetMigrationV16: CoreMigration = {
  version: 16,
  name: "model_budget_settings_and_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_budget_settings (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        currency TEXT NOT NULL CHECK(currency = 'CNY'),
        daily_limit_micros INTEGER CHECK(daily_limit_micros IS NULL OR daily_limit_micros >= 0),
        monthly_limit_micros INTEGER CHECK(monthly_limit_micros IS NULL OR monthly_limit_micros >= 0),
        hard_limit_enabled INTEGER NOT NULL CHECK(hard_limit_enabled IN (0, 1)),
        updated_at TEXT NOT NULL,
        actor_id TEXT NOT NULL
      );

      CREATE TABLE model_budget_audits (
        id TEXT PRIMARY KEY,
        previous_daily_limit_micros INTEGER,
        previous_monthly_limit_micros INTEGER,
        previous_hard_limit_enabled INTEGER,
        next_daily_limit_micros INTEGER,
        next_monthly_limit_micros INTEGER,
        next_hard_limit_enabled INTEGER NOT NULL,
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX model_budget_audits_created
        ON model_budget_audits(created_at DESC);
    `);
  }
};
