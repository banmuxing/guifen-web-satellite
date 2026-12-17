import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export interface ModelBudgetSettings {
  readonly currency: "CNY";
  readonly dailyLimitMicros: number | null;
  readonly monthlyLimitMicros: number | null;
  readonly hardLimitEnabled: boolean;
  readonly updatedAt: string | null;
}

function validLimit(value: number | null): boolean {
  return value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 9_000_000_000_000);
}

export class ModelBudgetRepository {
  constructor(private readonly database: CoreDatabase) {}

  getSettings(): ModelBudgetSettings {
    const row = this.database.prepare(
      "SELECT currency, daily_limit_micros, monthly_limit_micros, hard_limit_enabled, updated_at FROM model_budget_settings WHERE singleton_id = 1"
    ).get() as {
      currency: "CNY"; daily_limit_micros: number | null; monthly_limit_micros: number | null;
      hard_limit_enabled: number; updated_at: string;
    } | undefined;
    if (!row) return {
      currency: "CNY", dailyLimitMicros: null, monthlyLimitMicros: null,
      hardLimitEnabled: false, updatedAt: null
    };
    return {
      currency: row.currency,
      dailyLimitMicros: row.daily_limit_micros,
      monthlyLimitMicros: row.monthly_limit_micros,
      hardLimitEnabled: row.hard_limit_enabled === 1,
      updatedAt: row.updated_at
    };
  }

  setSettings(input: {
    dailyLimitMicros: number | null;
    monthlyLimitMicros: number | null;
    hardLimitEnabled: boolean;
  }, actorId: string): ModelBudgetSettings {
    if (!validLimit(input.dailyLimitMicros) || !validLimit(input.monthlyLimitMicros) ||
        typeof input.hardLimitEnabled !== "boolean" ||
        (input.hardLimitEnabled && input.dailyLimitMicros === null && input.monthlyLimitMicros === null)) {
      throw new Error("CORE_MODEL_BUDGET_SETTINGS_INVALID");
    }
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(actorId)) throw new Error("CORE_MODEL_BUDGET_ACTOR_INVALID");

    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const previous = this.getSettings();
      this.database.prepare(`
        INSERT INTO model_budget_settings (
          singleton_id, currency, daily_limit_micros, monthly_limit_micros,
          hard_limit_enabled, updated_at, actor_id
        ) VALUES (1, 'CNY', ?, ?, ?, ?, ?)
        ON CONFLICT(singleton_id) DO UPDATE SET
          daily_limit_micros = excluded.daily_limit_micros,
          monthly_limit_micros = excluded.monthly_limit_micros,
          hard_limit_enabled = excluded.hard_limit_enabled,
          updated_at = excluded.updated_at,
          actor_id = excluded.actor_id
      `).run(input.dailyLimitMicros, input.monthlyLimitMicros, input.hardLimitEnabled ? 1 : 0, now, actorId);
      this.database.prepare(`
        INSERT INTO model_budget_audits (
          id, previous_daily_limit_micros, previous_monthly_limit_micros,
          previous_hard_limit_enabled, next_daily_limit_micros,
          next_monthly_limit_micros, next_hard_limit_enabled, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        randomUUID(), previous.dailyLimitMicros, previous.monthlyLimitMicros,
        previous.hardLimitEnabled ? 1 : 0, input.dailyLimitMicros,
        input.monthlyLimitMicros, input.hardLimitEnabled ? 1 : 0, actorId, now
      );
    });
    save.immediate();
    return this.getSettings();
  }
}
