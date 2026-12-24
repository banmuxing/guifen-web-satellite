import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  createEvaluationRunPlan,
  parseEvaluationDataset,
  selectEvaluationDatasetCases
} from "../src/evaluation/runner.js";

const datasetRaw = readFileSync(new URL("../../../evaluation/agent-capability-baseline.v1.json", import.meta.url), "utf8");
const dataset = parseEvaluationDataset(datasetRaw);
const targetId = "research_fact_check-02";

test("P55 scoped evaluation: selects only requested immutable case in benchmark order", () => {
  const selected = selectEvaluationDatasetCases(dataset, [targetId]);
  assert.equal(selected.length, 1);
  assert.equal(selected[0]?.id, targetId);
  assert.deepEqual(selected[0], dataset.cases.find(item => item.id === targetId));
});

test("P55 scoped evaluation: rejects empty, duplicate, and unknown case selections", () => {
  assert.throws(() => selectEvaluationDatasetCases(dataset, []), /EVALUATION_CASE_SELECTION_INVALID/);
  assert.throws(() => selectEvaluationDatasetCases(dataset, [targetId, targetId]), /EVALUATION_CASE_SELECTION_INVALID/);
  assert.throws(() => selectEvaluationDatasetCases(dataset, ["not-a-benchmark-case"]), /EVALUATION_CASE_SELECTION_UNKNOWN_ID/);
});

test("P55 scoped evaluation: run plan retains full benchmark hash and exact source case", () => {
  const plan = createEvaluationRunPlan({
    datasetRaw,
    caseIds: [targetId],
    metadata: {
      coreCommitSha: "a0a975687730edbeaec2b99fce4dad473091769b",
      deploymentState: "isolated-p55-eval",
      provider: "deepseek",
      modelId: "deepseek-flash",
      promptPolicyVersion: "identity-v3-context-v2",
      toolsMocked: false
    }
  });
  assert.equal(plan.benchmark_sha256, createHash("sha256").update(datasetRaw, "utf8").digest("hex"));
  assert.equal(plan.cases.length, 1);
  assert.equal(plan.cases[0]?.id, targetId);
  assert.deepEqual(plan.cases[0], dataset.cases.find(item => item.id === targetId));
});

test("P55 scoped evaluation: omitting selection preserves the complete benchmark", () => {
  assert.deepEqual(selectEvaluationDatasetCases(dataset), dataset.cases);
});
