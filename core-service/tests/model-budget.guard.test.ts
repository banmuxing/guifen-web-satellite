import assert from "node:assert/strict";
import test from "node:test";
import type { CoreDatabase } from "../src/database.js";
import { ModelBudgetGuard } from "../src/model/model-budget.guard.js";
import type { ModelBudgetRepository } from "../src/model/model-budget.repository.js";

const settings = {
  currency: "CNY" as const,
  dailyLimitMicros: 4_000_000,
  monthlyLimitMicros: 100_000_000,
  hardLimitEnabled: true,
  updatedAt: null
};

function fakeGuard(rows: Array<Record<string, unknown>>, pending = 0) {
  const database = {
    prepare(sql: string) {
      if (sql.includes("COUNT(*)")) return { get: () => ({ count: pending }) };
      return { all: () => rows };
    }
  } as unknown as CoreDatabase;
  const repository = { getSettings: () => settings } as unknown as ModelBudgetRepository;
  return new ModelBudgetGuard(database, repository);
}

const pricedCall = {
  created_at: "2026-12-20T01:00:00.000Z",
  provider: "deepseek",
  model: "deepseek-flash",
  input_tokens: 1_000_000,
  output_tokens: 1_000_000,
  cache_hit_input_tokens: 500_000,
  cache_miss_input_tokens: 500_000
};

test("hard budget rejects before provider request when upper estimate reaches the limit", () => {
  const guard = fakeGuard([pricedCall]);
  assert.throws(
    () => guard.assertAllowed("deepseek-flash", "current-request"),
    (error: unknown) => error instanceof Error && error.message === "Daily model budget limit reached"
  );
});

test("hard budget fails closed while another request is pending or token usage is unknown", () => {
  assert.throws(
    () => fakeGuard([], 1).assertAllowed("deepseek-flash", "current-request"),
    /current usage is not fully known/
  );
  assert.throws(
    () => fakeGuard([{ ...pricedCall, input_tokens: null }]).assertAllowed("deepseek-flash", "current-request"),
    /current usage is not fully known/
  );
});

test("soft budget mode never blocks a model request", () => {
  const database = { prepare() { throw new Error("must not query in soft mode"); } } as unknown as CoreDatabase;
  const repository = { getSettings: () => ({ ...settings, hardLimitEnabled: false }) } as unknown as ModelBudgetRepository;
  const guard = new ModelBudgetGuard(database, repository);
  assert.doesNotThrow(() => guard.assertAllowed("deepseek-flash", "current-request"));
});


test("local Ollama inference bypasses cloud-token pricing gates", () => {
  assert.doesNotThrow(() => fakeGuard([]).assertAllowed("qwen3.5:9b-q4_K_M", "local-request", "ollama"));
});
