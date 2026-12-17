import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { ModelBudgetRepository } from "../src/model/model-budget.repository.js";

test("budget settings default to soft reminders and record secret-free changes", () => {
  const database = openDatabase(":memory:");
  try {
    const repository = new ModelBudgetRepository(database);
    assert.deepEqual(repository.getSettings(), {
      currency: "CNY",
      dailyLimitMicros: null,
      monthlyLimitMicros: null,
      hardLimitEnabled: false,
      updatedAt: null
    });

    const saved = repository.setSettings({
      dailyLimitMicros: 5_000_000,
      monthlyLimitMicros: 100_000_000,
      hardLimitEnabled: false
    }, "lan-admin");
    assert.equal(saved.dailyLimitMicros, 5_000_000);
    assert.equal(saved.monthlyLimitMicros, 100_000_000);
    assert.equal(saved.hardLimitEnabled, false);

    assert.throws(
      () => repository.setSettings({
        dailyLimitMicros: null, monthlyLimitMicros: null, hardLimitEnabled: true
      }, "lan-admin"),
      (error: unknown) => error instanceof Error && error.message === "CORE_MODEL_BUDGET_SETTINGS_INVALID"
    );

    const audits = database.prepare("SELECT * FROM model_budget_audits").all();
    assert.equal(audits.length, 1);
  } finally {
    database.close();
  }
});
