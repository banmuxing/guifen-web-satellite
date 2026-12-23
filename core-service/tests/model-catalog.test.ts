import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateModelCandidates,
  MODEL_CATALOG,
  MODEL_CATALOG_VERSION,
  MODEL_PRICE_CATALOG,
  MODEL_PRICE_CATALOG_VERSION
} from "../src/model/model-catalog.js";

function constraints(overrides: Partial<Parameters<typeof evaluateModelCandidates>[0]> = {}) {
  return {
    now: new Date("2026-12-23T12:00:00.000Z"),
    configuredProviderIds: ["deepseek", "openai", "gemini"],
    requiredCapabilities: ["text", "function_calling"] as const,
    inputTokens: 32_000,
    maxOutputTokens: 4_096,
    budgetCurrency: "USD",
    budgetRemainingMicros: 100_000_000,
    ...overrides
  };
}

test("catalog has a versioned model entry and evidence sources for every supported runtime model", () => {
  assert.equal(MODEL_CATALOG_VERSION, "2026-12-23.1");
  assert.equal(MODEL_PRICE_CATALOG_VERSION, "2026-12-23.1");
  assert.deepEqual(MODEL_CATALOG.map(model => model.modelId), [
    "deepseek-flash", "deepseek-v4-pro", "gpt-5.4-mini", "gemini-3.8-flash"
  ]);
  for (const model of MODEL_CATALOG) {
    assert.ok(model.capabilitySources.length > 0);
    assert.ok(model.capabilitySources.every(source => source.startsWith("https://")));
    assert.match(model.capabilityVerifiedAt, /^2026-12-\d{2}$/);
    assert.ok(model.coreCapabilities.includes("text"));
  }
  assert.ok(MODEL_PRICE_CATALOG.every(price => price.source.startsWith("https://")));
  const openai = MODEL_CATALOG.find(model => model.modelId === "gpt-5.4-mini");
  assert.ok(openai?.providerCapabilities.includes("image_input"));
  assert.ok(!openai?.coreCapabilities.includes("native_web_search"));
});

test("candidate filtering requires configured credentials, Core capabilities, context and output limits", () => {
  const missingCredential = evaluateModelCandidates(constraints({ configuredProviderIds: ["deepseek"] }));
  assert.ok(missingCredential.find(item => item.modelId === "gpt-5.4-mini")?.reasons.includes("provider_credential_not_configured"));

  const nativeSearch = evaluateModelCandidates(constraints({ requiredCapabilities: ["text", "native_web_search"] }));
  assert.deepEqual(nativeSearch.filter(item => item.eligible).map(item => item.modelId), ["deepseek-flash"]);

  const contextTooLarge = evaluateModelCandidates(constraints({ inputTokens: 1_100_000 }));
  assert.ok(contextTooLarge.every(item => !item.eligible));
  assert.ok(contextTooLarge.every(item => item.reasons.includes("context_window_exceeded")));

  const outputTooLarge = evaluateModelCandidates(constraints({ maxOutputTokens: 500_000 }));
  assert.ok(outputTooLarge.every(item => !item.eligible));
  assert.ok(outputTooLarge.every(item => item.reasons.includes("model_output_limit_exceeded")));
});

test("candidate filtering fails closed on unknown currency, stale prices and insufficient remaining budget", () => {
  const wrongCurrency = evaluateModelCandidates(constraints({ budgetCurrency: "CNY" }));
  assert.ok(wrongCurrency.every(item => item.reasons.includes("budget_currency_mismatch")));
  assert.ok(wrongCurrency.every(item => !item.reasons.includes("remaining_budget_exceeded")));

  const insufficientBudget = evaluateModelCandidates(constraints({ budgetRemainingMicros: 1 }));
  assert.ok(insufficientBudget.every(item => item.reasons.includes("remaining_budget_exceeded")));

  const stale = evaluateModelCandidates(constraints({
    now: new Date("2027-02-01T00:00:00.000Z"),
    maxPriceAgeDays: 30
  }));
  assert.ok(stale.every(item => item.reasons.includes("price_verification_stale")));
});

test("DeepSeek candidate estimate uses peak cache-miss and output rates without assuming cache hits", () => {
  const result = evaluateModelCandidates(constraints({ requiredCapabilities: ["text"] }));
  const flash = result.find(item => item.modelId === "deepseek-flash");
  assert.equal(flash?.eligible, true);
  assert.equal(flash?.currency, "USD");
  assert.equal(flash?.priceVersion, "deepseek-standard-2026-12-23");
  assert.equal(flash?.estimatedMaxCostMicros, 14_516); // 32k * $0.30/M + 4,096 * $1.20/M, rounded up
});

test("Gemini standard pricing changes on the published 2027-01-01 effective date", () => {
  const before = evaluateModelCandidates(constraints({
    requiredCapabilities: ["text"],
    now: new Date("2026-12-31T23:59:59.000Z")
  })).find(item => item.modelId === "gemini-3.8-flash");
  const after = evaluateModelCandidates(constraints({
    requiredCapabilities: ["text"],
    now: new Date("2027-01-01T00:00:00.000Z")
  })).find(item => item.modelId === "gemini-3.8-flash");

  assert.equal(before?.priceVersion, "gemini-3.8-flash-standard-through-2026-12-31");
  assert.equal(after?.priceVersion, "gemini-3.8-flash-standard-from-2027-01-01");
  assert.equal(after?.estimatedMaxCostMicros, (before?.estimatedMaxCostMicros ?? 0) * 2);
});

test("candidate preview never claims eligibility without a finite budget or valid token counts", () => {
  const invalidBudget = evaluateModelCandidates(constraints({ budgetRemainingMicros: Number.NaN }));
  assert.ok(invalidBudget.every(item => !item.eligible));
  assert.ok(invalidBudget.every(item => item.reasons.includes("budget_remaining_invalid")));

  const invalidTokens = evaluateModelCandidates(constraints({ inputTokens: -1 }));
  assert.ok(invalidTokens.every(item => item.reasons.includes("input_token_count_invalid")));
});
