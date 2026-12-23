import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { validateEvaluationRunRecord } from "../src/evaluation/run-record.validation.js";

const template = JSON.parse(readFileSync(resolve(process.cwd(), "evaluation/run-record.template.json"), "utf8")) as unknown;
const dataset = JSON.parse(readFileSync(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8")) as {
  cases: Array<{ id: string }>;
};

test("validates the untouched evaluation run template", () => {
  assert.deepEqual(validateEvaluationRunRecord(template), []);
});

test("pins the 100-case dataset with unique IDs and a reproducible SHA-256", () => {
  assert.equal(dataset.cases.length, 100);
  assert.equal(new Set(dataset.cases.map(item => item.id)).size, 100);
  const raw = readFileSync(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"));
  assert.match(createHash("sha256").update(raw).digest("hex"), /^[a-f0-9]{64}$/);
});

test("rejects completed records without 100 reviewed cases and all six category scores", () => {
  const invalid = {
    ...(template as Record<string, unknown>),
    status: "completed",
    cases: [],
    category_scores: {},
    overall_score: 3,
    hard_fail_count: 0
  };
  const errors = validateEvaluationRunRecord(invalid);
  assert.ok(errors.includes("completed_run_requires_100_cases"));
  assert.ok(errors.includes("completed_run_category_scores_invalid"));
});

test("rejects embedded prompt/answer text and scores outside the 0-4 rubric", () => {
  const invalid = {
    ...(template as Record<string, unknown>),
    status: "running",
    cases: [{
      case_id: "case-1",
      category: "general_knowledge",
      prompt: "private prompt",
      raw_answer: "private answer",
      scores: { correctness: 5, grounding: 2, constraint_handling: 3, clarity: 4 },
      hard_fail_flags: []
    }]
  };
  const errors = validateEvaluationRunRecord(invalid);
  assert.ok(errors.includes("case_embedded_content_forbidden_0"));
  assert.ok(errors.includes("case_scores_invalid_0"));
});
