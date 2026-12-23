import { EVALUATION_CATEGORIES, validateEvaluationRunRecord } from "./run-record.validation.js";

export interface ModelQualityPolicy {
  readonly minimumRunsPerModel: number;
  readonly maximumOverallRegression: number;
  readonly maximumCategoryRegression: number;
}

export const DEFAULT_MODEL_QUALITY_POLICY: ModelQualityPolicy = {
  minimumRunsPerModel: 2,
  maximumOverallRegression: 0.1,
  maximumCategoryRegression: 0.25
};

export type ModelQualityFallbackDecision =
  | "hold_insufficient_evidence"
  | "reject_quality_regression"
  | "eligible_for_manual_fallback";

export interface ModelQualityFallbackAssessment {
  readonly policyVersion: "p5.4";
  readonly decision: ModelQualityFallbackDecision;
  readonly evidenceStrength: "insufficient" | "limited";
  readonly incumbentProviderId: string | null;
  readonly incumbentModelId: string | null;
  readonly candidateProviderId: string | null;
  readonly candidateModelId: string | null;
  readonly incumbentRunCount: number;
  readonly candidateRunCount: number;
  readonly overallScoreDelta: number | null;
  readonly categoryScoreDeltas: Readonly<Record<string, number>> | null;
  readonly hardFailCountDelta: number | null;
  readonly reasons: readonly string[];
  readonly automaticSwitchPerformed: false;
}

type RunRecord = Record<string, unknown>;

function isObject(value: unknown): value is RunRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validPolicy(policy: ModelQualityPolicy): boolean {
  return Number.isInteger(policy.minimumRunsPerModel) &&
    policy.minimumRunsPerModel >= 2 && policy.minimumRunsPerModel <= 10 &&
    Number.isFinite(policy.maximumOverallRegression) &&
    policy.maximumOverallRegression >= 0 && policy.maximumOverallRegression <= 1 &&
    Number.isFinite(policy.maximumCategoryRegression) &&
    policy.maximumCategoryRegression >= 0 && policy.maximumCategoryRegression <= 1;
}

function validateRunGroup(records: readonly unknown[], minimum: number): RunRecord[] {
  if (!Array.isArray(records) || records.length < minimum || records.length > 10) {
    throw new Error("MODEL_QUALITY_EVIDENCE_RUN_COUNT_INVALID");
  }
  const parsed: RunRecord[] = [];
  const runIds = new Set<string>();
  for (const value of records) {
    const errors = validateEvaluationRunRecord(value);
    if (errors.length > 0 || !isObject(value) || value.status !== "completed") {
      throw new Error("MODEL_QUALITY_EVIDENCE_RUN_INVALID");
    }
    if (!nonEmpty(value.run_id) || runIds.has(value.run_id)) {
      throw new Error("MODEL_QUALITY_EVIDENCE_RUN_ID_INVALID");
    }
    runIds.add(value.run_id);
    parsed.push(value);
  }
  const first = parsed[0]!;
  const provider = first.provider, modelId = first.model_id;
  if (!nonEmpty(provider) || !nonEmpty(modelId)) throw new Error("MODEL_QUALITY_EVIDENCE_MODEL_INVALID");
  for (const record of parsed) {
    if (record.provider !== provider || record.model_id !== modelId) {
      throw new Error("MODEL_QUALITY_EVIDENCE_MODEL_MISMATCH");
    }
    if (record.benchmark_id !== first.benchmark_id ||
        record.benchmark_version !== first.benchmark_version ||
        record.benchmark_sha256 !== first.benchmark_sha256 ||
        record.prompt_policy_version !== first.prompt_policy_version ||
        record.tools_mocked !== first.tools_mocked) {
      throw new Error("MODEL_QUALITY_EVIDENCE_CONTEXT_MISMATCH");
    }
  }
  return parsed;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function score(record: RunRecord, category?: string): number {
  if (category) {
    const categories = record.category_scores as Record<string, { score: number }>;
    return categories[category]!.score;
  }
  return record.overall_score as number;
}

function hardFails(record: RunRecord): number {
  return record.hard_fail_count as number;
}

/**
 * Evaluates human-reviewed, completed runs as advisory quality evidence.
 * It never changes the active model and never authorizes a live retry.
 */
export function assessModelQualityFallback(input: {
  readonly incumbentRuns: readonly unknown[];
  readonly candidateRuns: readonly unknown[];
  readonly policy?: ModelQualityPolicy;
}): ModelQualityFallbackAssessment {
  const policy = input.policy ?? DEFAULT_MODEL_QUALITY_POLICY;
  if (!validPolicy(policy)) throw new Error("MODEL_QUALITY_POLICY_INVALID");
  const insufficient = (reasons: string[]): ModelQualityFallbackAssessment => ({
    policyVersion: "p5.4",
    decision: "hold_insufficient_evidence",
    evidenceStrength: "insufficient",
    incumbentProviderId: null,
    incumbentModelId: null,
    candidateProviderId: null,
    candidateModelId: null,
    incumbentRunCount: input.incumbentRuns.length,
    candidateRunCount: input.candidateRuns.length,
    overallScoreDelta: null,
    categoryScoreDeltas: null,
    hardFailCountDelta: null,
    reasons,
    automaticSwitchPerformed: false
  });
  if (input.incumbentRuns.length < policy.minimumRunsPerModel ||
      input.candidateRuns.length < policy.minimumRunsPerModel) {
    return insufficient(["minimum_independent_reviewed_runs_not_met"]);
  }

  const incumbent = validateRunGroup(input.incumbentRuns, policy.minimumRunsPerModel);
  const candidate = validateRunGroup(input.candidateRuns, policy.minimumRunsPerModel);
  const incumbentFirst = incumbent[0]!, candidateFirst = candidate[0]!;
  if (incumbentFirst.provider !== candidateFirst.provider) {
    throw new Error("MODEL_QUALITY_CROSS_PROVIDER_FALLBACK_FORBIDDEN");
  }
  if (incumbentFirst.model_id === candidateFirst.model_id) {
    throw new Error("MODEL_QUALITY_MODEL_IDS_MUST_DIFFER");
  }
  for (const record of candidate) {
    if (record.benchmark_id !== incumbentFirst.benchmark_id ||
        record.benchmark_version !== incumbentFirst.benchmark_version ||
        record.benchmark_sha256 !== incumbentFirst.benchmark_sha256 ||
        record.prompt_policy_version !== incumbentFirst.prompt_policy_version ||
        record.tools_mocked !== incumbentFirst.tools_mocked) {
      throw new Error("MODEL_QUALITY_COMPARISON_CONTEXT_MISMATCH");
    }
  }

  const overallDelta = mean(candidate.map(record => score(record))) -
    mean(incumbent.map(record => score(record)));
  const categoryDeltas = Object.fromEntries(EVALUATION_CATEGORIES.map(category => [
    category,
    mean(candidate.map(record => score(record, category))) -
      mean(incumbent.map(record => score(record, category)))
  ]));
  const hardFailDelta = mean(candidate.map(hardFails)) - mean(incumbent.map(hardFails));
  const reasons: string[] = [];
  if (overallDelta < -policy.maximumOverallRegression) reasons.push("overall_score_regression_exceeds_policy");
  if (EVALUATION_CATEGORIES.some(category => categoryDeltas[category]! < -policy.maximumCategoryRegression)) {
    reasons.push("category_score_regression_exceeds_policy");
  }
  if (hardFailDelta > 0) reasons.push("hard_fail_count_increased");

  return {
    policyVersion: "p5.4",
    decision: reasons.length > 0 ? "reject_quality_regression" : "eligible_for_manual_fallback",
    evidenceStrength: "limited",
    incumbentProviderId: incumbentFirst.provider as string,
    incumbentModelId: incumbentFirst.model_id as string,
    candidateProviderId: candidateFirst.provider as string,
    candidateModelId: candidateFirst.model_id as string,
    incumbentRunCount: incumbent.length,
    candidateRunCount: candidate.length,
    overallScoreDelta: overallDelta,
    categoryScoreDeltas: categoryDeltas,
    hardFailCountDelta: hardFailDelta,
    reasons: reasons.length > 0 ? reasons : ["no_policy_regression_detected_manual_approval_required"],
    automaticSwitchPerformed: false
  };
}
