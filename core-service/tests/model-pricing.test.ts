import assert from "node:assert/strict";
import test from "node:test";
import { estimateModelCosts } from "../src/model/model-pricing.js";

test("estimates idle DeepSeek Flash cost from known cache split", () => {
  const result = estimateModelCosts([{
    created_at: "2026-12-20T01:00:00.000Z",
    provider: "deepseek",
    model: "deepseek-flash",
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_hit_input_tokens: 500_000,
    cache_miss_input_tokens: 500_000
  }]);
  assert.deepEqual(result.total, {
    minCny: "4.510000",
    maxCny: "4.510000",
    pricedCalls: 1,
    incompleteCalls: 0,
    unpricedCalls: 0,
    unknownTokenCalls: 0,
    peakWindowUncertainCalls: 0
  });
});

test("returns a cost range for a weekday Beijing peak window", () => {
  const result = estimateModelCosts([{
    created_at: "2026-12-21T01:00:00.000Z",
    provider: "deepseek",
    model: "deepseek-flash",
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_hit_input_tokens: 500_000,
    cache_miss_input_tokens: 500_000
  }]);
  assert.equal(result.total.minCny, "4.510000");
  assert.equal(result.total.maxCny, "9.020000");
  assert.equal(result.total.peakWindowUncertainCalls, 1);
});

test("marks unknown cache composition and unsupported models instead of inventing exact cost", () => {
  const result = estimateModelCosts([
    {
      created_at: "2026-12-20T01:00:00.000Z",
      provider: "deepseek",
      model: "deepseek-flash",
      input_tokens: 1_000_000,
      output_tokens: 1_000_000,
      cache_hit_input_tokens: null,
      cache_miss_input_tokens: null
    },
    {
      created_at: "2026-12-20T01:00:00.000Z",
      provider: "unknown",
      model: "unknown",
      input_tokens: 100,
      output_tokens: 100,
      cache_hit_input_tokens: null,
      cache_miss_input_tokens: null
    }
  ]);
  assert.equal(result.total.minCny, "4.020000");
  assert.equal(result.total.maxCny, "5.000000");
  assert.equal(result.total.incompleteCalls, 1);
  assert.equal(result.total.unpricedCalls, 1);
});

test("rounds upper cost bounds upward so hard budgets never understate fractional micro-CNY", () => {
  const result = estimateModelCosts([{
    created_at: "2026-12-20T01:00:00.000Z",
    provider: "deepseek",
    model: "deepseek-flash",
    input_tokens: 1,
    output_tokens: 1,
    cache_hit_input_tokens: 1,
    cache_miss_input_tokens: 0
  }]);
  assert.equal(result.total.minCny, "0.000004");
  assert.equal(result.total.maxCny, "0.000005");
});
