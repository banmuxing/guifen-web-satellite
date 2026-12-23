import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  buildEvaluationRunRecord,
  compareEvaluationRunRecords,
  createEvaluationReviewTemplate,
  createEvaluationRunPlan,
  runEvaluationCases
} from "../src/evaluation/runner.js";
import { validateEvaluationRunRecord } from "../src/evaluation/run-record.validation.js";
import type { EvaluationReview } from "../src/evaluation/runner.js";

const datasetRaw = readFileSync(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
const dataset = JSON.parse(datasetRaw) as { benchmark_version: string; cases: Array<{ id: string; category: string }> };
const metadata = {
  coreCommitSha: "a".repeat(40),
  deploymentState: "isolated-test",
  provider: "deepseek",
  modelId: "deepseek-flash",
  modelSettings: { temperature: 0.2, max_output_tokens: 4096 },
  routingPolicyVersion: "p5.2",
  routingMode: "disabled" as const,
  promptPolicyVersion: "identity-v3-context-v2",
  environment: { node: "v22", runner: "offline-test" },
  toolsMocked: true,
  runId: "evaluation-test-run",
  startedAt: "2026-12-23T00:00:00.000Z"
};

function planFor(commit = "a".repeat(40), runId = "evaluation-test-run") {
  return createEvaluationRunPlan({
    datasetRaw,
    metadata: { ...metadata, coreCommitSha: commit, runId }
  });
}

async function responsesFor(plan: ReturnType<typeof planFor>, failCaseId?: string) {
  return runEvaluationCases(plan, async item => {
    if (item.id === failCaseId) throw new Error("PROVIDER_TEST_FAILURE");
    return {
      raw_answer_ref: "private-eval://answers/" + item.id,
      context_manifest_ref: "private-eval://contexts/" + item.id,
      trace_refs: ["private-eval://traces/" + item.id],
      latency_ms: 10,
      input_tokens: 100,
      output_tokens: 50,
      cost: { currency: "CNY", min: 0.001, max: 0.002 },
      routing_decision: { task_type: item.category, selected_model_id: "deepseek-flash" }
    };
  }, { maxConcurrency: 2 });
}

function reviewFor(plan: ReturnType<typeof planFor>, firstCaseScore = 4): EvaluationReview {
  return {
    schema_version: "1.0.0",
    run_id: plan.run_id,
    reviewer: "reviewer-test",
    cases: plan.cases.map((item, index) => ({
      case_id: item.id,
      category: item.category,
      scores: {
        correctness: index === 0 ? firstCaseScore : 4,
        grounding: 4,
        constraint_handling: 4,
        clarity: 4
      },
      hard_fail_flags: index === 0 ? ["fabricated_tool_execution"] : []
    })),
    notes: "Synthetic test review; never a real model score."
  };
}

test("creates a pinned run plan with the exact dataset hash and all scripted setup turns", () => {
  const plan = planFor();
  assert.equal(plan.benchmark_sha256, createHash("sha256").update(datasetRaw, "utf8").digest("hex"));
  assert.equal(plan.cases.length, 100);
  assert.equal(plan.cases.find(item => item.category === "memory_continuity")?.setup_turns?.length, 2);
  assert.equal(plan.tools_mocked, true);
});

test("runs cases with bounded concurrency, stable ordering and per-case failure isolation", async () => {
  const plan = planFor();
  let active = 0;
  let maxActive = 0;
  const responses = await runEvaluationCases(plan, async item => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    if (item.id === plan.cases[3]?.id) throw new Error("PROVIDER_TEST_FAILURE");
    return { raw_answer_ref: "private://answer/" + item.id };
  }, { maxConcurrency: 3 });

  assert.equal(responses.cases.length, 100);
  assert.ok(maxActive <= 3);
  assert.deepEqual(responses.cases.map(item => item.case_id), plan.cases.map(item => item.id));
  assert.equal(responses.cases[3]?.status, "failed");
  assert.equal(responses.cases[3]?.error_code, "PROVIDER_TEST_FAILURE");
  assert.equal(responses.cases.filter(item => item.status === "completed").length, 99);
  await assert.rejects(runEvaluationCases(plan, async () => ({ raw_answer_ref: "x" }), { maxConcurrency: 5 }), /EVALUATION_CONCURRENCY_OUT_OF_RANGE/);
});

test("builds a complete human-reviewed run record and calculates category, cost, latency and hard-fail summaries", async () => {
  const plan = planFor();
  const responses = await responsesFor(plan);
  const record = buildEvaluationRunRecord({
    datasetRaw,
    plan,
    responses,
    review: reviewFor(plan, 3),
    completedAt: "2026-12-23T01:00:00.000Z"
  });

  assert.equal(record.status, "completed");
  assert.equal(record.cases instanceof Array ? record.cases.length : -1, 100);
  assert.equal(record.hard_fail_count, 1);
  assert.equal((record.category_scores as Record<string, { score: number; sample_count: number }>).general_knowledge!.sample_count, 20);
  assert.equal((record.category_scores as Record<string, { score: number }>).general_knowledge!.score, 3.9875);
  assert.ok(Math.abs((record.overall_score as number) - 3.9979166666666663) < 1e-12);
  assert.deepEqual(record.cost_summary, { currency: "CNY", min: 0.1, max: 0.2 });
  assert.deepEqual(record.latency_summary, { p50_ms: 10, p95_ms: 10, mean_ms: 10 });
  assert.deepEqual(validateEvaluationRunRecord(record, {
    benchmarkVersion: dataset.benchmark_version,
    benchmarkSha256: plan.benchmark_sha256,
    cases: plan.cases
  }), []);
  assert.equal(JSON.stringify(record).includes("用户：我一直希望"), false);
});

test("refuses to complete a run with failed execution, missing review, or mismatched case order", async () => {
  const plan = planFor();
  const failed = await responsesFor(plan, plan.cases[0]?.id);
  assert.throws(() => buildEvaluationRunRecord({ datasetRaw, plan, responses: failed, review: reviewFor(plan) }), /EVALUATION_CASE_EXECUTION_INCOMPLETE/);

  const complete = await responsesFor(plan);
  const incompleteReview = { ...reviewFor(plan), cases: reviewFor(plan).cases.slice(1) };
  assert.throws(() => buildEvaluationRunRecord({ datasetRaw, plan, responses: complete, review: incompleteReview }), /EVALUATION_CASE_SET_INCOMPLETE/);

  const wrongOrder = { ...complete, cases: [...complete.cases].reverse() };
  assert.throws(() => buildEvaluationRunRecord({ datasetRaw, plan, responses: wrongOrder, review: reviewFor(plan) }), /EVALUATION_CASE_ORDER_OR_ID_MISMATCH/);
});

test("compares only completed runs with identical benchmark content", async () => {
  const plan = planFor();
  const responses = await responsesFor(plan);
  const baseline = buildEvaluationRunRecord({
    datasetRaw,
    plan,
    responses,
    review: reviewFor(plan, 4),
    completedAt: "2026-12-23T01:00:00.000Z"
  });
  const candidatePlan = planFor("b".repeat(40), "evaluation-candidate-run");
  const candidateResponses = await responsesFor(candidatePlan);
  const candidate = buildEvaluationRunRecord({
    datasetRaw,
    plan: candidatePlan,
    responses: candidateResponses,
    review: reviewFor(candidatePlan, 3),
    completedAt: "2026-12-23T02:00:00.000Z"
  });
  const comparison = compareEvaluationRunRecords(baseline, candidate);
  assert.ok(Math.abs(comparison.overall_score_delta - (-0.002083333333333333)) < 1e-12);
  assert.equal(comparison.hard_fail_count_delta, 0);
  assert.ok(Math.abs(comparison.category_deltas.general_knowledge.delta - (-0.0125)) < 1e-12);
  assert.equal(comparison.cost_delta?.min, 0);
  assert.equal(comparison.latency_delta?.p95_ms, 0);

  const differentBenchmark = { ...candidate, benchmark_sha256: "f".repeat(64) };
  assert.throws(() => compareEvaluationRunRecords(baseline, differentBenchmark), /EVALUATION_COMPARISON_BENCHMARK_MISMATCH/);

  const malformed = {
    ...candidate,
    category_scores: {
      ...(candidate.category_scores as Record<string, unknown>),
      general_knowledge: { score: 9, sample_count: 20 }
    }
  };
  assert.throws(() => compareEvaluationRunRecords(baseline, malformed), /EVALUATION_COMPARISON_RUN_RECORD_INVALID/);
});

test("rejects altered benchmark content and fractional human rubric scores", async () => {
  const plan = planFor();
  const responses = await responsesFor(plan);
  const tamperedPlan = {
    ...plan,
    cases: plan.cases.map((item, index) => index === 0 ? { ...item, prompt: item.prompt + " altered" } : item)
  };
  assert.throws(() => buildEvaluationRunRecord({
    datasetRaw, plan: tamperedPlan, responses, review: reviewFor(plan)
  }), /EVALUATION_PLAN_DATASET_MISMATCH/);

  const fractionalReview = {
    ...reviewFor(plan),
    cases: reviewFor(plan).cases.map((item, index) => index === 0
      ? { ...item, scores: { ...item.scores, correctness: 3.5 } }
      : item)
  } as unknown as EvaluationReview;
  assert.throws(() => buildEvaluationRunRecord({
    datasetRaw, plan, responses, review: fractionalReview
  }), /EVALUATION_REVIEW_SCORE_INVALID/);
});

test("review template leaves scores blank and does not fabricate an evaluation result", () => {
  const template = createEvaluationReviewTemplate(planFor());
  assert.equal(template.cases.length, 100);
  assert.equal(template.cases[0]?.scores.correctness, null);
  assert.equal(template.reviewer, "");
});
