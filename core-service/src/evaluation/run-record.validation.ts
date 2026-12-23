export const EVALUATION_CATEGORIES = [
  "general_knowledge", "complex_reasoning", "research_fact_check",
  "memory_continuity", "personality_dialogue", "planning_tool_execution"
] as const;

const SCORE_KEYS = ["correctness", "grounding", "constraint_handling", "clarity"] as const;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function score(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 4;
}

/** Offline-only validator; never calls providers or reads conversation content. */
export function validateEvaluationRunRecord(value: unknown): string[] {
  const errors: string[] = [];
  if (!object(value)) return ["record_must_be_object"];
  if (value.schema_version !== "1.0.0") errors.push("schema_version_invalid");
  if (value.benchmark_id !== "guifen-core-agent-capability-baseline") errors.push("benchmark_id_invalid");
  if (!["not_run", "running", "completed", "failed"].includes(String(value.status))) errors.push("status_invalid");
  if (value.core_commit_sha !== null && (typeof value.core_commit_sha !== "string" || !/^[a-f0-9]{40}$/i.test(value.core_commit_sha))) errors.push("core_commit_sha_invalid");
  if (value.benchmark_sha256 !== null && (typeof value.benchmark_sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(value.benchmark_sha256))) errors.push("benchmark_sha256_invalid");
  if (!Array.isArray(value.routing_decisions)) errors.push("routing_decisions_invalid");
  else value.routing_decisions.forEach((item, index) => {
    if (!object(item) || typeof item.task_type !== "string" || typeof item.selected_model_id !== "string") errors.push("routing_decision_invalid_" + index);
  });
  if (!Array.isArray(value.cases)) errors.push("cases_invalid");
  else {
    const ids = new Set<string>();
    value.cases.forEach((item, index) => {
      if (!object(item)) { errors.push("case_invalid_" + index); return; }
      if (typeof item.case_id !== "string" || item.case_id.length === 0) errors.push("case_id_invalid_" + index);
      else if (ids.has(item.case_id)) errors.push("case_id_duplicate_" + index);
      else ids.add(item.case_id);
      if (typeof item.category !== "string" || !EVALUATION_CATEGORIES.includes(item.category as typeof EVALUATION_CATEGORIES[number])) errors.push("case_category_invalid_" + index);
      const caseScores = item.scores;
      if (!object(caseScores) || !SCORE_KEYS.every(key => score(caseScores[key]))) errors.push("case_scores_invalid_" + index);
      if (!Array.isArray(item.hard_fail_flags) || !item.hard_fail_flags.every(flag => typeof flag === "string")) errors.push("case_hard_fail_flags_invalid_" + index);
      if (item.raw_answer !== undefined || item.prompt !== undefined) errors.push("case_embedded_content_forbidden_" + index);
      for (const key of ["latency_ms", "input_tokens", "output_tokens"] as const) {
        const field = item[key];
        if (field !== null && field !== undefined && (!Number.isInteger(field) || Number(field) < 0)) errors.push("case_" + key + "_invalid_" + index);
      }
      if (item.cost !== null && item.cost !== undefined) {
        if (!object(item.cost) || !["CNY", "USD"].includes(String(item.cost.currency)) ||
          typeof item.cost.min !== "number" || typeof item.cost.max !== "number" ||
          item.cost.min < 0 || item.cost.max < item.cost.min) errors.push("case_cost_invalid_" + index);
      }
    });
  }
  if (value.status === "completed") {
    if (!Array.isArray(value.cases) || value.cases.length !== 100) errors.push("completed_run_requires_100_cases");
    const categoryScores = value.category_scores;
    if (!object(categoryScores) || !EVALUATION_CATEGORIES.every(category => {
      const item = categoryScores[category];
      return object(item) && score(item.score) && Number.isInteger(item.sample_count) && Number(item.sample_count) > 0;
    })) errors.push("completed_run_category_scores_invalid");
    if (!score(value.overall_score)) errors.push("completed_run_overall_score_invalid");
    if (!Number.isInteger(value.hard_fail_count) || Number(value.hard_fail_count) < 0) errors.push("completed_run_hard_fail_count_invalid");
    if (object(categoryScores)) {
      const samples = EVALUATION_CATEGORIES.reduce((sum, category) => sum + Number(object(categoryScores[category]) ? categoryScores[category].sample_count : 0), 0);
      if (samples !== 100) errors.push("completed_run_category_sample_count_mismatch");
    }
    if (Array.isArray(value.cases)) {
      const hardFails = value.cases.reduce((sum, item) => sum + (object(item) && Array.isArray(item.hard_fail_flags) ? item.hard_fail_flags.length : 0), 0);
      if (value.hard_fail_count !== hardFails) errors.push("completed_run_hard_fail_count_mismatch");
    }
  }
  if (value.status === "not_run" && Array.isArray(value.cases) && value.cases.length > 0) errors.push("not_run_record_must_not_contain_cases");
  return errors;
}
