import assert from "node:assert/strict";
import { test } from "node:test";
import { EVALUATION_CATEGORIES } from "../src/evaluation/run-record.validation.js";
import { assessModelQualityFallback } from "../src/evaluation/model-quality-policy.js";

const categoryCounts = [20, 20, 15, 15, 15, 15];

function record(input: {
  runId: string;
  modelId: string;
  score: number;
  hardFailCount?: number;
  benchmarkHash?: string;
  promptPolicy?: string;
}) {
  let remainingHardFails = input.hardFailCount ?? 0;
  const cases = EVALUATION_CATEGORIES.flatMap((category, categoryIndex) => {
    const count = categoryCounts[categoryIndex]!;
    const baseScore = Math.floor(input.score);
    const higherScoreCount = Math.max(0, Math.min(count, Math.round((input.score - baseScore) * count)));
    return Array.from({ length: count }, (_, index) => {
      const rating = baseScore + (index < higherScoreCount ? 1 : 0);
      const hasHardFail = remainingHardFails > 0;
      if (hasHardFail) remainingHardFails -= 1;
      return {
        case_id: category + "-" + index,
        category,
        scores: { correctness: rating, grounding: rating, constraint_handling: rating, clarity: rating },
        hard_fail_flags: hasHardFail ? ["reviewed_hard_fail"] : []
      };
    });
  });
  const categoryScores = Object.fromEntries(EVALUATION_CATEGORIES.map(category => {
    const categoryCases = cases.filter(item => item.category === category);
    const categoryScore = categoryCases.reduce((sum, item) => sum + item.scores.correctness, 0) / categoryCases.length;
    return [category, { score: categoryScore, sample_count: categoryCases.length }];
  }));
  const overallScore = EVALUATION_CATEGORIES.reduce((sum, category) =>
    sum + (categoryScores[category as keyof typeof categoryScores]?.score ?? 0), 0) / EVALUATION_CATEGORIES.length;
  return {
    schema_version: "1.0.0",
    benchmark_id: "guifen-core-agent-capability-baseline",
    run_id: input.runId,
    status: "completed",
    core_commit_sha: "a".repeat(40),
    benchmark_version: "1.0.0",
    benchmark_sha256: input.benchmarkHash ?? "b".repeat(64),
    provider: "deepseek",
    model_id: input.modelId,
    prompt_policy_version: input.promptPolicy ?? "identity-v3-context-v2",
    tools_mocked: true,
    started_at: "2026-12-20T00:00:00.000Z",
    completed_at: "2026-12-20T00:10:00.000Z",
    reviewer: "human-reviewer",
    cases,
    category_scores: categoryScores,
    overall_score: overallScore,
    hard_fail_count: input.hardFailCount ?? 0,
    cost_summary: null,
    latency_summary: null,
    routing_decisions: []
  };
}

test("holds when fewer than two independent reviewed runs exist", () => {
  const assessment = assessModelQualityFallback({
    incumbentRuns: [record({ runId: "i1", modelId: "deepseek-flash", score: 3 })],
    candidateRuns: [record({ runId: "c1", modelId: "deepseek-v4-pro", score: 3 })]
  });
  assert.equal(assessment.decision, "hold_insufficient_evidence");
  assert.equal(assessment.automaticSwitchPerformed, false);
});

test("allows a manually reviewed fallback when repeated evidence shows no material regression", () => {
  const assessment = assessModelQualityFallback({
    incumbentRuns: [
      record({ runId: "i1", modelId: "deepseek-flash", score: 3.2 }),
      record({ runId: "i2", modelId: "deepseek-flash", score: 3.2 })
    ],
    candidateRuns: [
      record({ runId: "c1", modelId: "deepseek-v4-pro", score: 3.15 }),
      record({ runId: "c2", modelId: "deepseek-v4-pro", score: 3.15 })
    ]
  });
  assert.equal(assessment.decision, "eligible_for_manual_fallback");
  assert.equal(assessment.evidenceStrength, "limited");
  assert.equal(assessment.automaticSwitchPerformed, false);
  assert.ok((assessment.overallScoreDelta ?? 0) < 0);
  assert.ok((assessment.overallScoreDelta ?? 0) >= -0.1);
});

test("rejects new hard failures even when aggregate score is higher", () => {
  const assessment = assessModelQualityFallback({
    incumbentRuns: [
      record({ runId: "i1", modelId: "deepseek-flash", score: 3 }),
      record({ runId: "i2", modelId: "deepseek-flash", score: 3 })
    ],
    candidateRuns: [
      record({ runId: "c1", modelId: "deepseek-v4-pro", score: 3.8, hardFailCount: 1 }),
      record({ runId: "c2", modelId: "deepseek-v4-pro", score: 3.8 })
    ]
  });
  assert.equal(assessment.decision, "reject_quality_regression");
  assert.ok(assessment.reasons.includes("hard_fail_count_increased"));
});

test("rejects benchmark and prompt-policy mismatches", () => {
  assert.throws(() => assessModelQualityFallback({
    incumbentRuns: [
      record({ runId: "i1", modelId: "deepseek-flash", score: 3 }),
      record({ runId: "i2", modelId: "deepseek-flash", score: 3 })
    ],
    candidateRuns: [
      record({ runId: "c1", modelId: "deepseek-v4-pro", score: 3, benchmarkHash: "c".repeat(64) }),
      record({ runId: "c2", modelId: "deepseek-v4-pro", score: 3, benchmarkHash: "c".repeat(64) })
    ]
  }), /COMPARISON_CONTEXT_MISMATCH/);
});

test("forbids cross-provider fallback and malformed evidence", () => {
  const incumbent = [
    record({ runId: "i1", modelId: "deepseek-flash", score: 3 }),
    record({ runId: "i2", modelId: "deepseek-flash", score: 3 })
  ];
  const crossProvider = [
    { ...record({ runId: "c1", modelId: "other", score: 3 }), provider: "openai" },
    { ...record({ runId: "c2", modelId: "other", score: 3 }), provider: "openai" }
  ];
  assert.throws(() => assessModelQualityFallback({ incumbentRuns: incumbent, candidateRuns: crossProvider }), /CROSS_PROVIDER_FALLBACK_FORBIDDEN/);
  assert.throws(() => assessModelQualityFallback({ incumbentRuns: incumbent, candidateRuns: [{ status: "completed" }, {}] }), /EVIDENCE_RUN_INVALID/);
});
