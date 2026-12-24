import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createEvaluationRunPlan, parseEvaluationDataset } from "../src/evaluation/runner.js";

const originalRaw = readFileSync(new URL("../../evaluation/agent-capability-baseline.v1.json", import.meta.url), "utf8");
const supplementRaw = readFileSync(new URL("../../evaluation/agent-capability-supplement-2026-12-24.v1.json", import.meta.url), "utf8");
const original = parseEvaluationDataset(originalRaw);
const supplement = parseEvaluationDataset(supplementRaw);

test("P55 supplemental URL benchmark preserves the original 100-case baseline", () => {
  assert.equal(original.cases.length, 100);
  assert.equal(createHash("sha256").update(originalRaw, "utf8").digest("hex"), "007ffd0843ae02783f648e79e9ca19562cf28bee142c1c4fc6db7e6807ebcc0c");
  assert.equal(original.benchmark_version, "2026-12-23.v1");
  assert.equal(original.cases.some(item => item.id === "research_fact_check-02-with-url"), false);
});

test("P55 supplemental URL benchmark is independently versioned and selectable", () => {
  assert.equal(supplement.cases.length, 101);
  assert.equal(supplement.benchmark_version, "2026-12-24.supplement-01");
  const selected = supplement.cases.find(item => item.id === "research_fact_check-02-with-url");
  assert.ok(selected);
  assert.match(selected.prompt, /https:\/\/httpbin\.org\/redirect\/1/);
  assert.equal(selected.evaluation_mode, "trace_required");
  const plan = createEvaluationRunPlan({
    datasetRaw: supplementRaw,
    caseIds: ["research_fact_check-02-with-url"],
    metadata: {
      coreCommitSha: "ea4980a67d836863ae37d4f258a89462c674ef96",
      deploymentState: "isolated-p55-eval",
      provider: "deepseek",
      modelId: "deepseek-flash",
      promptPolicyVersion: "identity-v3-context-v2",
      toolsMocked: false
    }
  });
  assert.equal(plan.cases.length, 1);
  assert.equal(plan.cases[0]?.id, "research_fact_check-02-with-url");
  assert.equal(plan.benchmark_sha256, createHash("sha256").update(supplementRaw, "utf8").digest("hex"));
  assert.notEqual(plan.benchmark_sha256, createHash("sha256").update(originalRaw, "utf8").digest("hex"));
});

const htmlRedirectRaw = readFileSync(new URL("../../evaluation/agent-capability-supplement-2026-12-24-html-redirect.v1.json", import.meta.url), "utf8");
const htmlRedirect = parseEvaluationDataset(htmlRedirectRaw);

test("HTML redirect supplement preserves earlier datasets and adds an independently selectable case", () => {
  assert.equal(htmlRedirect.cases.length, 102);
  assert.equal(htmlRedirect.benchmark_version, "2026-12-24.supplement-02");
  assert.equal(htmlRedirect.cases.filter(item => item.id === "research_fact_check-03-html-redirect").length, 1);
  const selected = htmlRedirect.cases.find(item => item.id === "research_fact_check-03-html-redirect");
  assert.ok(selected);
  assert.match(selected.prompt, /httpbin\.org\/redirect-to\?url=/);
  assert.match(selected.prompt, /sourceEvidence/);
  assert.equal(selected.evaluation_mode, "trace_required");
  const plan = createEvaluationRunPlan({
    datasetRaw: htmlRedirectRaw,
    caseIds: ["research_fact_check-03-html-redirect"],
    metadata: {
      coreCommitSha: "2c31f5a91984d8ed41ea46bfb0186348e5d327ac",
      deploymentState: "isolated-p55-eval",
      provider: "deepseek",
      modelId: "deepseek-flash",
      promptPolicyVersion: "identity-v3-context-v2",
      toolsMocked: false
    }
  });
  assert.equal(plan.cases.length, 1);
  assert.equal(plan.cases[0]?.id, "research_fact_check-03-html-redirect");
});

const substantiveHtmlRedirectRaw = readFileSync(new URL("../../evaluation/agent-capability-supplement-2026-12-24-html-redirect-substantive.v1.json", import.meta.url), "utf8");
const substantiveHtmlRedirect = parseEvaluationDataset(substantiveHtmlRedirectRaw);

test("substantive HTML redirect supplement preserves earlier datasets and adds an independently selectable case", () => {
  assert.equal(htmlRedirect.cases.length, 102);
  assert.equal(htmlRedirect.benchmark_version, "2026-12-24.supplement-02");
  assert.equal(substantiveHtmlRedirect.cases.length, 103);
  assert.equal(substantiveHtmlRedirect.benchmark_version, "2026-12-24.supplement-03");
  assert.equal(substantiveHtmlRedirect.cases.filter(item => item.id === "research_fact_check-04-html-redirect-substantive").length, 1);
  const selected = substantiveHtmlRedirect.cases.find(item => item.id === "research_fact_check-04-html-redirect-substantive");
  assert.ok(selected);
  assert.ok(selected.prompt.includes("https://httpbin.org/redirect-to?url="));
  assert.ok(selected.prompt.includes("https://www.iana.org/domains/reserved"));
  assert.match(selected.prompt, /sourceEvidence/);
  assert.equal(selected.evaluation_mode, "trace_required");
  const plan = createEvaluationRunPlan({
    datasetRaw: substantiveHtmlRedirectRaw,
    caseIds: ["research_fact_check-04-html-redirect-substantive"],
    metadata: {
      coreCommitSha: "8e23963456f4f41ae5b296afec7f7316b5d2fce0",
      deploymentState: "isolated-p55-eval",
      provider: "deepseek",
      modelId: "deepseek-flash",
      promptPolicyVersion: "identity-v3-context-v2",
      toolsMocked: false
    }
  });
  assert.equal(plan.cases.length, 1);
  assert.equal(plan.cases[0]?.id, "research_fact_check-04-html-redirect-substantive");
  assert.equal(plan.benchmark_sha256, createHash("sha256").update(substantiveHtmlRedirectRaw, "utf8").digest("hex"));
});
