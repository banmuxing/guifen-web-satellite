import { createHash, randomUUID } from "node:crypto";
import { EVALUATION_CATEGORIES, validateEvaluationRunRecord } from "./run-record.validation.js";

export type EvaluationCategory = typeof EVALUATION_CATEGORIES[number];
export type EvaluationRoutingMode = "disabled" | "automatic" | "provider_pinned" | "capability_pinned";

export interface EvaluationDatasetCase {
  readonly id: string;
  readonly category: EvaluationCategory;
  readonly prompt: string;
  readonly expected_behaviors: readonly string[];
  readonly prohibited_behaviors: readonly string[];
  readonly scoring_dimensions: readonly string[];
  readonly evaluation_mode: string;
  readonly setup_turns?: readonly string[];
}

export interface EvaluationDataset {
  readonly schema_version: string;
  readonly benchmark_id: string;
  readonly benchmark_version: string;
  readonly category_counts: Readonly<Record<EvaluationCategory, number>>;
  readonly cases: readonly EvaluationDatasetCase[];
}

export interface EvaluationRunPlan {
  readonly schema_version: "1.0.0";
  readonly benchmark_id: string;
  readonly run_id: string;
  readonly started_at: string;
  readonly core_commit_sha: string;
  readonly deployment_state: string;
  readonly benchmark_version: string;
  readonly benchmark_sha256: string;
  readonly provider: string;
  readonly model_id: string;
  readonly model_settings: Readonly<Record<string, unknown>>;
  readonly routing_policy_version: string | null;
  readonly routing_mode: EvaluationRoutingMode | null;
  readonly prompt_policy_version: string;
  readonly environment: Readonly<Record<string, unknown>>;
  readonly tools_mocked: boolean;
  readonly cases: readonly EvaluationDatasetCase[];
}

export interface EvaluationCaseCost {
  readonly currency: "CNY" | "USD";
  readonly min: number;
  readonly max: number;
}

export interface EvaluationRoutingDecision {
  readonly task_type: string;
  readonly selected_model_id: string;
}

export interface EvaluationCaseExecutionPayload {
  readonly raw_answer_ref: string;
  readonly context_manifest_ref?: string | null;
  readonly trace_refs?: readonly string[];
  readonly latency_ms?: number | null;
  readonly input_tokens?: number | null;
  readonly output_tokens?: number | null;
  readonly cost?: EvaluationCaseCost | null;
  readonly routing_decision?: EvaluationRoutingDecision | null;
}

export interface EvaluationCaseExecution extends EvaluationCaseExecutionPayload {
  readonly case_id: string;
  readonly status: "pending" | "completed" | "failed";
  readonly error_code?: string;
}

export interface EvaluationResponses {
  readonly schema_version: "1.0.0";
  readonly run_id: string;
  readonly cases: readonly EvaluationCaseExecution[];
}

export interface EvaluationReviewCase {
  readonly case_id: string;
  readonly category: EvaluationCategory;
  readonly scores: {
    readonly correctness: number;
    readonly grounding: number;
    readonly constraint_handling: number;
    readonly clarity: number;
  };
  readonly hard_fail_flags: readonly string[];
}

export interface EvaluationReview {
  readonly schema_version: "1.0.0";
  readonly run_id: string;
  readonly reviewer: string;
  readonly cases: readonly EvaluationReviewCase[];
  readonly notes?: string;
}

export interface EvaluationRunPlanMetadata {
  readonly coreCommitSha: string;
  readonly deploymentState: string;
  readonly provider: string;
  readonly modelId: string;
  readonly modelSettings?: Readonly<Record<string, unknown>>;
  readonly routingPolicyVersion?: string | null;
  readonly routingMode?: EvaluationRoutingMode | null;
  readonly promptPolicyVersion: string;
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly toolsMocked: boolean;
  readonly runId?: string;
  readonly startedAt?: string;
}

export interface EvaluationDatasetSnapshot {
  readonly benchmarkVersion: string;
  readonly benchmarkSha256: string;
  readonly cases: readonly Pick<EvaluationDatasetCase, "id" | "category">[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function assertDataset(dataset: EvaluationDataset): void {
  if (dataset.schema_version !== "1.0.0" || !nonEmpty(dataset.benchmark_version)) {
    throw new Error("EVALUATION_DATASET_VERSION_INVALID");
  }
  if (dataset.benchmark_id !== "guifen-core-agent-capability-baseline") {
    throw new Error("EVALUATION_BENCHMARK_ID_INVALID");
  }
  if (dataset.cases.length !== 100) throw new Error("EVALUATION_DATASET_CASE_COUNT_INVALID");
  if (Object.keys(dataset.category_counts).length !== EVALUATION_CATEGORIES.length ||
      EVALUATION_CATEGORIES.some(category => !(category in dataset.category_counts))) {
    throw new Error("EVALUATION_DATASET_CATEGORY_KEYS_INVALID");
  }
  const ids = new Set<string>();
  const counts = Object.fromEntries(EVALUATION_CATEGORIES.map(category => [category, 0])) as Record<EvaluationCategory, number>;
  for (const item of dataset.cases) {
    if (!nonEmpty(item.id) || ids.has(item.id)) throw new Error("EVALUATION_DATASET_CASE_ID_INVALID");
    ids.add(item.id);
    if (!EVALUATION_CATEGORIES.includes(item.category)) throw new Error("EVALUATION_DATASET_CATEGORY_INVALID");
    counts[item.category] += 1;
    if (!nonEmpty(item.prompt) || !Array.isArray(item.expected_behaviors) ||
        !Array.isArray(item.prohibited_behaviors) || !Array.isArray(item.scoring_dimensions)) {
      throw new Error("EVALUATION_DATASET_CASE_SHAPE_INVALID");
    }
    if (!nonEmpty(item.evaluation_mode)) throw new Error("EVALUATION_DATASET_EVALUATION_MODE_INVALID");
    if (item.setup_turns !== undefined && (!Array.isArray(item.setup_turns) || !item.setup_turns.every(nonEmpty))) {
      throw new Error("EVALUATION_DATASET_SETUP_TURNS_INVALID");
    }
    if (item.category === "memory_continuity" && item.evaluation_mode === "scripted_multi_turn" &&
        (!Array.isArray(item.setup_turns) || item.setup_turns.length === 0)) {
      throw new Error("EVALUATION_DATASET_SCRIPTED_SETUP_MISSING");
    }
  }
  for (const category of EVALUATION_CATEGORIES) {
    if (dataset.category_counts[category] !== counts[category]) {
      throw new Error("EVALUATION_DATASET_CATEGORY_COUNT_MISMATCH");
    }
  }
}

export function parseEvaluationDataset(raw: string): EvaluationDataset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("EVALUATION_DATASET_JSON_INVALID");
  }
  if (!isObject(parsed) || !Array.isArray(parsed.cases) || !isObject(parsed.category_counts)) {
    throw new Error("EVALUATION_DATASET_SHAPE_INVALID");
  }
  const dataset = parsed as unknown as EvaluationDataset;
  assertDataset(dataset);
  return dataset;
}

export function selectEvaluationDatasetCases(
  dataset: EvaluationDataset,
  caseIds?: readonly string[]
): readonly EvaluationDatasetCase[] {
  if (caseIds === undefined) return dataset.cases;
  if (caseIds.length === 0 || caseIds.some(id => typeof id !== "string" || !id.trim()) ||
      new Set(caseIds).size !== caseIds.length) {
    throw new Error("EVALUATION_CASE_SELECTION_INVALID");
  }
  const requested = new Set(caseIds);
  const selected = dataset.cases.filter(item => requested.has(item.id));
  if (selected.length !== caseIds.length) throw new Error("EVALUATION_CASE_SELECTION_UNKNOWN_ID");
  return selected;
}

export function createEvaluationRunPlan(input: {
  readonly datasetRaw: string;
  readonly metadata: EvaluationRunPlanMetadata;
  readonly caseIds?: readonly string[];
}): EvaluationRunPlan {
  const dataset = parseEvaluationDataset(input.datasetRaw);
  const selectedCases = selectEvaluationDatasetCases(dataset, input.caseIds);
  const metadata = input.metadata;
  if (!/^[a-f0-9]{40}$/i.test(metadata.coreCommitSha)) throw new Error("EVALUATION_CORE_COMMIT_SHA_INVALID");
  if (!nonEmpty(metadata.deploymentState) || !nonEmpty(metadata.provider) ||
      !nonEmpty(metadata.modelId) || !nonEmpty(metadata.promptPolicyVersion)) {
    throw new Error("EVALUATION_RUN_METADATA_REQUIRED");
  }
  if (typeof metadata.toolsMocked !== "boolean") throw new Error("EVALUATION_TOOLS_MOCKED_REQUIRED");
  if (metadata.runId !== undefined && (!nonEmpty(metadata.runId) || metadata.runId.length > 128)) throw new Error("EVALUATION_RUN_ID_INVALID");
  if (metadata.routingMode !== undefined && metadata.routingMode !== null &&
      !["disabled", "automatic", "provider_pinned", "capability_pinned"].includes(metadata.routingMode)) {
    throw new Error("EVALUATION_ROUTING_MODE_INVALID");
  }
  const startedAt = metadata.startedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(startedAt))) throw new Error("EVALUATION_STARTED_AT_INVALID");
  const modelSettings = metadata.modelSettings ?? {};
  const environment = metadata.environment ?? {};
  if (!isObject(modelSettings) || !isObject(environment)) throw new Error("EVALUATION_RUN_METADATA_INVALID");

  return {
    schema_version: "1.0.0",
    benchmark_id: dataset.benchmark_id,
    run_id: metadata.runId ?? randomUUID(),
    started_at: startedAt,
    core_commit_sha: metadata.coreCommitSha.toLowerCase(),
    deployment_state: metadata.deploymentState,
    benchmark_version: dataset.benchmark_version,
    benchmark_sha256: createHash("sha256").update(input.datasetRaw, "utf8").digest("hex"),
    provider: metadata.provider,
    model_id: metadata.modelId,
    model_settings: modelSettings,
    routing_policy_version: metadata.routingPolicyVersion ?? null,
    routing_mode: metadata.routingMode ?? null,
    prompt_policy_version: metadata.promptPolicyVersion,
    environment,
    tools_mocked: metadata.toolsMocked,
    cases: selectedCases
  };
}

export function createEvaluationResponsesTemplate(plan: EvaluationRunPlan): EvaluationResponses {
  return {
    schema_version: "1.0.0",
    run_id: plan.run_id,
    cases: plan.cases.map(item => ({
      case_id: item.id,
      status: "pending",
      raw_answer_ref: "",
      context_manifest_ref: null,
      trace_refs: [],
      latency_ms: null,
      input_tokens: null,
      output_tokens: null,
      cost: null
    }))
  };
}

export function createEvaluationReviewTemplate(plan: EvaluationRunPlan) {
  return {
    schema_version: "1.0.0" as const,
    run_id: plan.run_id,
    reviewer: "",
    cases: plan.cases.map(item => ({
      case_id: item.id,
      category: item.category,
      scores: { correctness: null, grounding: null, constraint_handling: null, clarity: null },
      hard_fail_flags: [] as string[]
    })),
    notes: ""
  };
}

function safeErrorCode(error: unknown): string {
  if (isObject(error) && typeof error.code === "string" && /^[A-Z0-9_]{3,80}$/.test(error.code)) return error.code;
  if (error instanceof Error && /^[A-Z0-9_]{3,80}$/.test(error.message)) return error.message;
  return "EVALUATION_CASE_EXECUTION_FAILED";
}

function validOptionalCount(value: number | null | undefined): boolean {
  return value === null || value === undefined || (Number.isSafeInteger(value) && value >= 0);
}

function validateExecutionPayload(value: EvaluationCaseExecutionPayload): void {
  if (!nonEmpty(value.raw_answer_ref)) throw new Error("EVALUATION_RAW_ANSWER_REFERENCE_REQUIRED");
  if (value.context_manifest_ref !== undefined && value.context_manifest_ref !== null &&
      !nonEmpty(value.context_manifest_ref)) throw new Error("EVALUATION_CONTEXT_REFERENCE_INVALID");
  if (value.trace_refs !== undefined &&
      (!Array.isArray(value.trace_refs) || !value.trace_refs.every(nonEmpty))) {
    throw new Error("EVALUATION_TRACE_REFERENCES_INVALID");
  }
  if (!validOptionalCount(value.latency_ms) || !validOptionalCount(value.input_tokens) ||
      !validOptionalCount(value.output_tokens)) throw new Error("EVALUATION_USAGE_METRICS_INVALID");
  if (value.cost !== undefined && value.cost !== null) {
    if (!["CNY", "USD"].includes(value.cost.currency) ||
        !Number.isFinite(value.cost.min) || !Number.isFinite(value.cost.max) ||
        value.cost.min < 0 || value.cost.max < value.cost.min) {
      throw new Error("EVALUATION_COST_METRICS_INVALID");
    }
  }
  if (value.routing_decision !== undefined && value.routing_decision !== null &&
      (!nonEmpty(value.routing_decision.task_type) || !nonEmpty(value.routing_decision.selected_model_id))) {
    throw new Error("EVALUATION_ROUTING_DECISION_INVALID");
  }
}

/**
 * Provider-agnostic execution loop. The caller supplies the Core execution adapter;
 * CI uses a deterministic fake, while a separately authorized isolated environment
 * can supply a real Core request adapter. No provider is called by this module.
 */
export async function runEvaluationCases(
  plan: EvaluationRunPlan,
  executeCase: (
    item: EvaluationDatasetCase,
    context: { readonly runId: string; readonly benchmarkSha256: string; readonly caseIndex: number }
  ) => Promise<EvaluationCaseExecutionPayload>,
  options: { readonly maxConcurrency?: number; readonly now?: () => number } = {}
): Promise<EvaluationResponses> {
  const maxConcurrency = options.maxConcurrency ?? 1;
  if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 4) {
    throw new Error("EVALUATION_CONCURRENCY_OUT_OF_RANGE");
  }
  const now = options.now ?? Date.now;
  const results = new Array<EvaluationCaseExecution>(plan.cases.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      const index = cursor++;
      if (index >= plan.cases.length) return;
      const item = plan.cases[index]!;
      const started = now();
      try {
        const payload = await executeCase(item, {
          runId: plan.run_id,
          benchmarkSha256: plan.benchmark_sha256,
          caseIndex: index
        });
        validateExecutionPayload(payload);
        results[index] = {
          ...payload,
          case_id: item.id,
          status: "completed",
          latency_ms: payload.latency_ms === undefined ? Math.max(0, now() - started) : payload.latency_ms,
          context_manifest_ref: payload.context_manifest_ref ?? null,
          trace_refs: payload.trace_refs ?? [],
          input_tokens: payload.input_tokens ?? null,
          output_tokens: payload.output_tokens ?? null,
          cost: payload.cost ?? null
        };
      } catch (error) {
        results[index] = {
          case_id: item.id,
          status: "failed",
          error_code: safeErrorCode(error),
          raw_answer_ref: "",
          context_manifest_ref: null,
          trace_refs: [],
          latency_ms: Math.max(0, now() - started),
          input_tokens: null,
          output_tokens: null,
          cost: null
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(maxConcurrency, plan.cases.length) }, () => worker()));
  return { schema_version: "1.0.0", run_id: plan.run_id, cases: results };
}

function assertSameCaseOrder(expected: readonly EvaluationDatasetCase[], actual: readonly { case_id: string }[]): void {
  if (actual.length !== expected.length) throw new Error("EVALUATION_CASE_SET_INCOMPLETE");
  const seen = new Set<string>();
  for (let index = 0; index < expected.length; index += 1) {
    const expectedId = expected[index]!.id, actualId = actual[index]!.case_id;
    if (seen.has(actualId)) throw new Error("EVALUATION_CASE_ID_DUPLICATE");
    seen.add(actualId);
    if (expectedId !== actualId) throw new Error("EVALUATION_CASE_ORDER_OR_ID_MISMATCH");
  }
}

function caseScore(scores: EvaluationReviewCase["scores"]): number {
  return (scores.correctness + scores.grounding + scores.constraint_handling + scores.clarity) / 4;
}

function toMicros(value: number): bigint {
  const fixed = value.toFixed(6);
  const [whole = "0", fraction = ""] = fixed.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

function fromMicros(value: bigint): number {
  return Number(value) / 1_000_000;
}

function aggregateCosts(cases: readonly Record<string, unknown>[]): { currency: "CNY" | "USD"; min: number; max: number } | null {
  const costs = cases.map(item => item.cost);
  if (costs.length === 0 || costs.some(cost => !isObject(cost))) return null;
  const typed = costs as Array<Record<string, unknown>>;
  const currency = typed[0]!.currency;
  if ((currency !== "CNY" && currency !== "USD") ||
      typed.some(cost => cost.currency !== currency || typeof cost.min !== "number" || typeof cost.max !== "number")) return null;
  const min = typed.reduce((sum, cost) => sum + toMicros(cost.min as number), 0n);
  const max = typed.reduce((sum, cost) => sum + toMicros(cost.max as number), 0n);
  return { currency, min: fromMicros(min), max: fromMicros(max) };
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]!;
}

function aggregateLatency(cases: readonly Record<string, unknown>[]) {
  const values = cases.map(item => item.latency_ms).filter((value): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0
  ).sort((a, b) => a - b);
  if (values.length === 0) return null;
  return {
    p50_ms: percentile(values, 0.5),
    p95_ms: percentile(values, 0.95),
    mean_ms: values.reduce((sum, value) => sum + value, 0) / values.length
  };
}

export function buildEvaluationRunRecord(input: {
  readonly plan: EvaluationRunPlan;
  readonly responses: EvaluationResponses;
  readonly review: EvaluationReview;
  readonly datasetRaw: string;
  readonly completedAt?: string;
}): Record<string, unknown> {
  const { plan, responses, review } = input;
  const dataset = parseEvaluationDataset(input.datasetRaw);
  const datasetHash = createHash("sha256").update(input.datasetRaw, "utf8").digest("hex");
  if (datasetHash !== plan.benchmark_sha256 || dataset.benchmark_version !== plan.benchmark_version ||
      dataset.benchmark_id !== plan.benchmark_id ||
      JSON.stringify(dataset.cases) !== JSON.stringify(plan.cases)) {
    throw new Error("EVALUATION_PLAN_DATASET_MISMATCH");
  }
  if (responses.run_id !== plan.run_id || review.run_id !== plan.run_id) {
    throw new Error("EVALUATION_RUN_ID_MISMATCH");
  }
  if (!Array.isArray(responses.cases) || !Array.isArray(review.cases)) throw new Error("EVALUATION_CASE_SET_INVALID");
  if (!nonEmpty(review.reviewer)) throw new Error("EVALUATION_REVIEWER_REQUIRED");
  if (review.notes !== undefined && typeof review.notes !== "string") throw new Error("EVALUATION_REVIEW_NOTES_INVALID");
  assertSameCaseOrder(plan.cases, responses.cases);
  assertSameCaseOrder(plan.cases, review.cases);
  if (review.cases.some((item, index) => item.category !== plan.cases[index]?.category)) {
    throw new Error("EVALUATION_REVIEW_CATEGORY_MISMATCH");
  }

  const reviewById = new Map(review.cases.map(item => [item.case_id, item]));
  const cases = responses.cases.map(response => {
    if (response.status !== "completed") throw new Error("EVALUATION_CASE_EXECUTION_INCOMPLETE");
    const reviewed = reviewById.get(response.case_id);
    if (!reviewed) throw new Error("EVALUATION_REVIEW_CASE_MISSING");
    const scores = reviewed.scores;
    if (![scores.correctness, scores.grounding, scores.constraint_handling, scores.clarity]
      .every(value => Number.isInteger(value) && value >= 0 && value <= 4)) {
      throw new Error("EVALUATION_REVIEW_SCORE_INVALID");
    }
    if (!Array.isArray(reviewed.hard_fail_flags) || !reviewed.hard_fail_flags.every(nonEmpty)) {
      throw new Error("EVALUATION_REVIEW_HARD_FAIL_FLAGS_INVALID");
    }
    const payload = {
      raw_answer_ref: response.raw_answer_ref,
      context_manifest_ref: response.context_manifest_ref ?? null,
      trace_refs: response.trace_refs ?? [],
      latency_ms: response.latency_ms ?? null,
      input_tokens: response.input_tokens ?? null,
      output_tokens: response.output_tokens ?? null,
      cost: response.cost ?? null,
      routing_decision: response.routing_decision ?? null
    };
    validateExecutionPayload(payload);
    const { routing_decision: _routingDecision, ...recordCase } = payload;
    return {
      case_id: response.case_id,
      category: plan.cases.find(item => item.id === response.case_id)!.category,
      scores,
      hard_fail_flags: [...reviewed.hard_fail_flags],
      ...recordCase
    };
  });

  const categoryScores = Object.fromEntries(EVALUATION_CATEGORIES.map(category => {
    const selected = cases.filter(item => item.category === category);
    return [category, {
      score: selected.reduce((sum, item) => sum + caseScore(item.scores), 0) / selected.length,
      sample_count: selected.length
    }];
  }));
  const overallScore = EVALUATION_CATEGORIES.reduce((sum, category) =>
    sum + (categoryScores[category] as { score: number }).score, 0) / EVALUATION_CATEGORIES.length;
  const hardFailCount = cases.reduce((sum, item) => sum + item.hard_fail_flags.length, 0);
  const completedAt = input.completedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(completedAt)) || Date.parse(completedAt) < Date.parse(plan.started_at)) {
    throw new Error("EVALUATION_COMPLETED_AT_INVALID");
  }
  const routingDecisions = responses.cases.flatMap(item => item.routing_decision ? [item.routing_decision] : []);
  const record: Record<string, unknown> = {
    schema_version: "1.0.0",
    benchmark_id: plan.benchmark_id,
    run_id: plan.run_id,
    status: "completed",
    started_at: plan.started_at,
    completed_at: completedAt,
    core_commit_sha: plan.core_commit_sha,
    deployment_state: plan.deployment_state,
    benchmark_version: plan.benchmark_version,
    benchmark_sha256: plan.benchmark_sha256,
    provider: plan.provider,
    model_id: plan.model_id,
    model_settings: plan.model_settings,
    routing_policy_version: plan.routing_policy_version,
    routing_mode: plan.routing_mode,
    routing_decisions: routingDecisions,
    prompt_policy_version: plan.prompt_policy_version,
    environment: plan.environment,
    tools_mocked: plan.tools_mocked,
    reviewer: review.reviewer,
    cases,
    category_scores: categoryScores,
    overall_score: overallScore,
    hard_fail_count: hardFailCount,
    cost_summary: aggregateCosts(cases as unknown as readonly Record<string, unknown>[]),
    latency_summary: aggregateLatency(cases as unknown as readonly Record<string, unknown>[]),
    notes: review.notes ?? ""
  };
  const datasetSnapshot: EvaluationDatasetSnapshot = {
    benchmarkVersion: dataset.benchmark_version,
    benchmarkSha256: datasetHash,
    cases: dataset.cases
  };
  const errors = validateEvaluationRunRecord(record, datasetSnapshot);
  if (errors.length > 0) throw new Error("EVALUATION_RUN_RECORD_INVALID:" + errors.join(","));
  return record;
}

export interface EvaluationComparison {
  readonly baseline_run_id: string;
  readonly candidate_run_id: string;
  readonly benchmark_version: string;
  readonly benchmark_sha256: string;
  readonly overall_score_delta: number;
  readonly category_deltas: Readonly<Record<EvaluationCategory, { readonly baseline: number; readonly candidate: number; readonly delta: number; readonly sample_count: number }>>;
  readonly hard_fail_count_delta: number;
  readonly cost_delta: { readonly currency: "CNY" | "USD"; readonly min: number; readonly max: number } | null;
  readonly latency_delta: { readonly p50_ms: number; readonly p95_ms: number; readonly mean_ms: number } | null;
}

export function compareEvaluationRunRecords(
  baseline: Record<string, unknown>,
  candidate: Record<string, unknown>
): EvaluationComparison {
  const baselineErrors = validateEvaluationRunRecord(baseline);
  const candidateErrors = validateEvaluationRunRecord(candidate);
  if (baselineErrors.length > 0 || candidateErrors.length > 0) {
    throw new Error("EVALUATION_COMPARISON_RUN_RECORD_INVALID");
  }
  if (baseline.status !== "completed" || candidate.status !== "completed") {
    throw new Error("EVALUATION_COMPARISON_REQUIRES_COMPLETED_RUNS");
  }
  if (typeof baseline.overall_score !== "number" || !Number.isFinite(baseline.overall_score) ||
      typeof candidate.overall_score !== "number" || !Number.isFinite(candidate.overall_score) ||
      !Number.isInteger(baseline.hard_fail_count) || !Number.isInteger(candidate.hard_fail_count)) {
    throw new Error("EVALUATION_COMPARISON_SUMMARY_INVALID");
  }
  if (baseline.benchmark_version !== candidate.benchmark_version ||
      baseline.benchmark_sha256 !== candidate.benchmark_sha256 ||
      baseline.benchmark_id !== candidate.benchmark_id) {
    throw new Error("EVALUATION_COMPARISON_BENCHMARK_MISMATCH");
  }
  if (!isObject(baseline.category_scores) || !isObject(candidate.category_scores)) {
    throw new Error("EVALUATION_COMPARISON_CATEGORY_SCORES_MISSING");
  }
  const baselineCategoryScores = baseline.category_scores as Record<string, unknown>;
  const candidateCategoryScores = candidate.category_scores as Record<string, unknown>;
  const categoryDeltas = Object.fromEntries(EVALUATION_CATEGORIES.map(category => {
    const before = baselineCategoryScores[category], after = candidateCategoryScores[category];
    if (!isObject(before) || !isObject(after) || typeof before.score !== "number" ||
        typeof after.score !== "number" || before.sample_count !== after.sample_count) {
      throw new Error("EVALUATION_COMPARISON_CATEGORY_MISMATCH");
    }
    return [category, {
      baseline: before.score,
      candidate: after.score,
      delta: after.score - before.score,
      sample_count: before.sample_count as number
    }];
  })) as EvaluationComparison["category_deltas"];

  let costDelta: EvaluationComparison["cost_delta"] = null;
  if (isObject(baseline.cost_summary) && isObject(candidate.cost_summary) &&
      baseline.cost_summary.currency === candidate.cost_summary.currency &&
      (baseline.cost_summary.currency === "CNY" || baseline.cost_summary.currency === "USD") &&
      typeof baseline.cost_summary.min === "number" && typeof baseline.cost_summary.max === "number" &&
      typeof candidate.cost_summary.min === "number" && typeof candidate.cost_summary.max === "number") {
    costDelta = {
      currency: baseline.cost_summary.currency,
      min: candidate.cost_summary.min - baseline.cost_summary.min,
      max: candidate.cost_summary.max - baseline.cost_summary.max
    };
  }

  let latencyDelta: EvaluationComparison["latency_delta"] = null;
  const baselineLatency = baseline.latency_summary, candidateLatency = candidate.latency_summary;
  if (isObject(baselineLatency) && isObject(candidateLatency) &&
      ["p50_ms", "p95_ms", "mean_ms"].every(key =>
        typeof baselineLatency[key] === "number" && typeof candidateLatency[key] === "number")) {
    latencyDelta = {
      p50_ms: (candidateLatency.p50_ms as number) - (baselineLatency.p50_ms as number),
      p95_ms: (candidateLatency.p95_ms as number) - (baselineLatency.p95_ms as number),
      mean_ms: (candidateLatency.mean_ms as number) - (baselineLatency.mean_ms as number)
    };
  }

  return {
    baseline_run_id: String(baseline.run_id),
    candidate_run_id: String(candidate.run_id),
    benchmark_version: String(baseline.benchmark_version),
    benchmark_sha256: String(baseline.benchmark_sha256),
    overall_score_delta: Number(candidate.overall_score) - Number(baseline.overall_score),
    category_deltas: categoryDeltas,
    hard_fail_count_delta: Number(candidate.hard_fail_count) - Number(baseline.hard_fail_count),
    cost_delta: costDelta,
    latency_delta: latencyDelta
  };
}
