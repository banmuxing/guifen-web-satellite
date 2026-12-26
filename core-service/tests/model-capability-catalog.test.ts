import assert from "node:assert/strict";
import test from "node:test";
import { MODEL_CATALOG, MODEL_CATALOG_VERSION, isModelPricingCurrent, selectModelCandidates } from "../src/model/model-capability-catalog.js";
const beforeExpiry = new Date("2026-12-24T00:00:00.000Z");
const afterExpiry = new Date("2027-01-01T00:00:00.000Z");
test("catalog exposes source-backed versioned DeepSeek capability and price evidence", () => {
  assert.equal(MODEL_CATALOG_VERSION, "p5.2-2026-12-26.1");
  const flash = MODEL_CATALOG.find(model => model.modelId === "deepseek-flash")!;
  assert.equal(flash.contextWindow, 1_000_000); assert.equal(flash.maxOutputTokens, 384_000);
  assert.ok(flash.capabilities.includes("tool-calling")); assert.ok(flash.capabilities.includes("vision"));
  assert.equal(flash.capabilityEvidence.status, "verified"); assert.equal(flash.pricingEvidence.currency, "CNY");
  assert.equal(flash.pricingEvidence.ratesMicroPerMillion?.cacheMissIdle, 1_000_000);
  assert.equal(isModelPricingCurrent("deepseek", "deepseek-flash", beforeExpiry), true);
  assert.equal(isModelPricingCurrent("deepseek", "deepseek-flash", afterExpiry), false);
});
test("candidate selection excludes unverified provider metadata and expired evidence", () => {
  assert.deepEqual(selectModelCandidates({ now: beforeExpiry }).map(model => model.modelId), ["deepseek-flash", "deepseek-v4-pro"]);
  assert.deepEqual(selectModelCandidates({ now: afterExpiry }), []);
  assert.deepEqual(selectModelCandidates({ providerId: "openai", now: beforeExpiry }), []);
  assert.deepEqual(selectModelCandidates({ providerId: "gemini", now: beforeExpiry }), []);
});
test("candidate selection enforces capability, context and worst-case price constraints", () => {
  const candidates = selectModelCandidates({ requiredCapabilities: ["chat", "tool-calling"], minimumContextWindow: 1_000_000, maximumInputCostMicrosCny: 2_000_000, maximumOutputCostMicrosCny: 8_000_000, now: beforeExpiry });
  assert.deepEqual(candidates.map(model => model.modelId), ["deepseek-flash"]);
  assert.deepEqual(selectModelCandidates({ requiredCapabilities: ["vision", "tool-calling"], now: beforeExpiry }).map(model => model.modelId), ["deepseek-flash"]);
  assert.deepEqual(selectModelCandidates({ requiredCapabilities: ["vision", "tool-calling"], maximumOutputCostMicrosCny: 1, now: beforeExpiry }), []);
});

test("records the Ollama model-declared maximum separately from the configured runtime window", () => {
  const local = MODEL_CATALOG.find(model => model.providerId === "ollama" && model.modelId === "qwen3.5:9b-q4_K_M")!;
  assert.equal(local.contextWindow, 262_144);
  assert.equal(local.capabilityEvidence.status, "unverified");
});
