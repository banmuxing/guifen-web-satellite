export const EVALUATION_CATEGORIES = [
  "general_knowledge", "complex_reasoning", "research_fact_check",
  "memory_continuity", "personality_dialogue", "planning_tool_execution"
] as const;

const SCORE_KEYS = ["correctness", "grounding", "constraint_handling", "clarity"] as const;

export interface ExpectedEvaluationDataset {
  readonly benchmarkVersion: string;
  readonly benchmarkSha256: string;
  readonly cases: readonly { readonly id: string; readonly category: string }[];
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function score(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4;
}
function averageScore(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 4;
}
function finiteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function closeEnough(left: number, right: number): boolean {
  return Math.abs(left - right) < 1e-9;
}

/** Offline-only validator; never calls providers or reads conversation content. */
export function validateEvaluationRunRecord(
  value: unknown,
  expectedDataset?: ExpectedEvaluationDataset
): string[] {
  const errors: string[] = [];
  if (!object(value)) return ["record_must_be_object"];
  if (value.schema_version !== "1.0.0") errors.push("schema_version_invalid");
  if (value.benchmark_id !== "guifen-core-agent-capability-baseline") errors.push("benchmark_id_invalid");
  if (!["not_run", "running", "completed", "failed"].includes(String(value.status))) errors.push("status_invalid");
  if (value.run_id !== null && (typeof value.run_id !== "string" || value.run_id.trim().length === 0)) errors.push("run_id_invalid");
  if (value.core_commit_sha !== null && (typeof value.core_commit_sha !== "string" || !/^[a-f0-9]{40}$/i.test(value.core_commit_sha))) errors.push("core_commit_sha_invalid");
  if (value.benchmark_sha256 !== null && (typeof value.benchmark_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.benchmark_sha256))) errors.push("benchmark_sha256_invalid");
  if (!Array.isArray(value.routing_decisions)) errors.push("routing_decisions_invalid");
  else value.routing_decisions.forEach((item, index) => {
    if (!object(item) || typeof item.task_type !== "string" || typeof item.selected_model_id !== "string") errors.push("routing_decision_invalid_" + index);
  });

  const caseCounts = Object.fromEntries(EVALUATION_CATEGORIES.map(category => [category, 0])) as Record<typeof EVALUATION_CATEGORIES[number], number>;
  const scoreValuesByCategory = new Map<string, number[]>();
  const seenIds = new Set<string>();
  if (!Array.isArray(value.cases)) errors.push("cases_invalid");
  else {
    value.cases.forEach((item, index) => {
      if (!object(item)) { errors.push("case_invalid_" + index); return; }
      if (typeof item.case_id !== "string" || item.case_id.length === 0) errors.push("case_id_invalid_" + index);
      else if (seenIds.has(item.case_id)) errors.push("case_id_duplicate_" + index);
      else seenIds.add(item.case_id);
      if (typeof item.category !== "string" || !EVALUATION_CATEGORIES.includes(item.category as typeof EVALUATION_CATEGORIES[number])) {
        errors.push("case_category_invalid_" + index);
      } else {
        caseCounts[item.category as typeof EVALUATION_CATEGORIES[number]] += 1;
      }
      const scores = item.scores;
      if (!object(scores) || !SCORE_KEYS.every(key => score(scores[key]))) {
        errors.push("case_scores_invalid_" + index);
      } else if (typeof item.category === "string") {
        const categoryScores = scoreValuesByCategory.get(item.category) ?? [];
        categoryScores.push(SCORE_KEYS.reduce((sum, key) => sum + Number(scores[key]), 0) / SCORE_KEYS.length);
        scoreValuesByCategory.set(item.category, categoryScores);
      }
      if (!Array.isArray(item.hard_fail_flags) || !item.hard_fail_flags.every(flag => typeof flag === "string")) errors.push("case_hard_fail_flags_invalid_" + index);
      if (item.raw_answer !== undefined || item.prompt !== undefined) errors.push("case_embedded_content_forbidden_" + index);
      if (item.raw_answer_ref !== undefined && item.raw_answer_ref !== null &&
          (typeof item.raw_answer_ref !== "string" || item.raw_answer_ref.trim().length === 0)) errors.push("case_raw_answer_ref_invalid_" + index);
      if (item.context_manifest_ref !== undefined && item.context_manifest_ref !== null && typeof item.context_manifest_ref !== "string") errors.push("case_context_manifest_ref_invalid_" + index);
      if (item.trace_refs !== undefined && (!Array.isArray(item.trace_refs) || !item.trace_refs.every(ref => typeof ref === "string"))) errors.push("case_trace_refs_invalid_" + index);
      for (const key of ["latency_ms", "input_tokens", "output_tokens"] as const) {
        const field = item[key];
        if (field !== null && field !== undefined && (!Number.isSafeInteger(field) || Number(field) < 0)) errors.push("case_" + key + "_invalid_" + index);
      }
      if (item.cost !== null && item.cost !== undefined) {
        if (!object(item.cost) || !["CNY", "USD"].includes(String(item.cost.currency)) ||
          !finiteNonNegative(item.cost.min) || !finiteNonNegative(item.cost.max) ||
          Number(item.cost.max) < Number(item.cost.min)) errors.push("case_cost_invalid_" + index);
      }
    });
  }

  if (value.status === "completed") {
    if (!Array.isArray(value.cases) || value.cases.length !== 100) errors.push("completed_run_requires_100_cases");
    if (typeof value.run_id !== "string" || value.run_id.trim().length === 0) errors.push("completed_run_id_required");
    if (typeof value.core_commit_sha !== "string" || !/^[a-f0-9]{40}$/i.test(value.core_commit_sha)) errors.push("completed_run_core_commit_required");
    if (typeof value.benchmark_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.benchmark_sha256)) errors.push("completed_run_benchmark_hash_required");
    if (typeof value.provider !== "string" || !value.provider.trim()) errors.push("completed_run_provider_required");
    if (typeof value.model_id !== "string" || !value.model_id.trim()) errors.push("completed_run_model_required");
    if (typeof value.prompt_policy_version !== "string" || !value.prompt_policy_version.trim()) errors.push("completed_run_prompt_policy_required");
    if (typeof value.reviewer !== "string" || !value.reviewer.trim()) errors.push("completed_run_reviewer_required");
    if (typeof value.tools_mocked !== "boolean") errors.push("completed_run_tools_mocked_required");
    if (typeof value.started_at !== "string" || !Number.isFinite(Date.parse(value.started_at))) errors.push("completed_run_started_at_invalid");
    if (typeof value.completed_at !== "string" || !Number.isFinite(Date.parse(value.completed_at)) ||
        (typeof value.started_at === "string" && Date.parse(value.completed_at) < Date.parse(value.started_at))) errors.push("completed_run_completed_at_invalid");

    const categoryScores = value.category_scores;
    if (!object(categoryScores) || !EVALUATION_CATEGORIES.every(category => {
      const item = categoryScores[category];
      return object(item) && averageScore(item.score) && Number.isInteger(item.sample_count) && Number(item.sample_count) > 0;
    })) {
      errors.push("completed_run_category_scores_invalid");
    } else {
      const sampleTotal = EVALUATION_CATEGORIES.reduce((sum, category) =>
        sum + Number((categoryScores[category] as Record<string, unknown>).sample_count), 0);
      if (sampleTotal !== 100) errors.push("completed_run_category_sample_count_mismatch");
      for (const category of EVALUATION_CATEGORIES) {
        const expectedCount = caseCounts[category];
        const entry = categoryScores[category] as Record<string, unknown>;
        if (entry.sample_count !== expectedCount) errors.push("completed_run_category_case_count_mismatch_" + category);
        const values = scoreValuesByCategory.get(category) ?? [];
        if (values.length > 0) {
          const expectedScore = values.reduce((sum, value) => sum + value, 0) / values.length;
          if (!closeEnough(Number(entry.score), expectedScore)) errors.push("completed_run_category_score_mismatch_" + category);
        }
      }
      const expectedOverall = EVALUATION_CATEGORIES.reduce((sum, category) =>
        sum + Number((categoryScores[category] as Record<string, unknown>).score), 0) / EVALUATION_CATEGORIES.length;
      if (!averageScore(value.overall_score)) errors.push("completed_run_overall_score_invalid");
      else if (!closeEnough(Number(value.overall_score), expectedOverall)) errors.push("completed_run_overall_score_mismatch");
    }

    if (!Number.isInteger(value.hard_fail_count) || Number(value.hard_fail_count) < 0) errors.push("completed_run_hard_fail_count_invalid");
    if (Array.isArray(value.cases)) {
      const hardFails = value.cases.reduce((sum, item) =>
        sum + (object(item) && Array.isArray(item.hard_fail_flags) ? item.hard_fail_flags.length : 0), 0);
      if (value.hard_fail_count !== hardFails) errors.push("completed_run_hard_fail_count_mismatch");
    }
    if (object(value.cost_summary) && (!["CNY", "USD"].includes(String(value.cost_summary.currency)) ||
        !finiteNonNegative(value.cost_summary.min) || !finiteNonNegative(value.cost_summary.max) ||
        Number(value.cost_summary.max) < Number(value.cost_summary.min))) errors.push("completed_run_cost_summary_invalid");
    if (value.cost_summary !== null && value.cost_summary !== undefined && !object(value.cost_summary)) errors.push("completed_run_cost_summary_invalid");
    const latencySummary = value.latency_summary;
    if (object(latencySummary) && !["p50_ms", "p95_ms", "mean_ms"].every(key => finiteNonNegative(latencySummary[key]))) {
      errors.push("completed_run_latency_summary_invalid");
    }
    if (value.latency_summary !== null && value.latency_summary !== undefined && !object(value.latency_summary)) errors.push("completed_run_latency_summary_invalid");
  }

  if (value.billing !== undefined) {
    const billing = value.billing;
    if (!object(billing) ||
        !["CNY", "USD"].includes(String(billing.currency)) ||
        !Number.isSafeInteger(billing.actual_cost_micros) || Number(billing.actual_cost_micros) < 0 ||
        typeof billing.evidence_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(billing.evidence_sha256) ||
        typeof billing.evidence_ref !== "string" || billing.evidence_ref.trim().length === 0 ||
        typeof billing.reviewed_by !== "string" || billing.reviewed_by.trim().length === 0 ||
        typeof billing.reviewed_at !== "string" || !Number.isFinite(Date.parse(billing.reviewed_at))) {
      errors.push("run_billing_evidence_invalid");
    }
  }

  if (value.status === "not_run" && Array.isArray(value.cases) && value.cases.length > 0) errors.push("not_run_record_must_not_contain_cases");

  if (expectedDataset) {
    if (value.benchmark_version !== expectedDataset.benchmarkVersion) errors.push("benchmark_version_mismatch");
    if (value.benchmark_sha256 !== expectedDataset.benchmarkSha256) errors.push("benchmark_sha256_mismatch");
    const actualCases = value.cases;
    if (!Array.isArray(actualCases) || actualCases.length !== expectedDataset.cases.length) {
      errors.push("benchmark_case_count_mismatch");
    } else {
      expectedDataset.cases.forEach((expected, index) => {
        const actual = actualCases[index];
        if (!object(actual) || actual.case_id !== expected.id || actual.category !== expected.category) {
          errors.push("benchmark_case_identity_mismatch_" + index);
        }
      });
    }
  }
  return errors;
}
