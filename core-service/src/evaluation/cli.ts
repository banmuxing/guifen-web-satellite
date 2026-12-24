import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  buildEvaluationRunRecord,
  compareEvaluationRunRecords,
  createEvaluationReviewTemplate,
  createEvaluationResponsesTemplate,
  createEvaluationRunPlan,
  parseEvaluationDataset,
  selectEvaluationDatasetCases
} from "./runner.js";
import type { EvaluationReview, EvaluationResponses, EvaluationRunPlan } from "./runner.js";
import { createProviderBillingEvidence, verifyProviderBillingEvidenceArtifacts } from "./billing-evidence.js";
import { EvaluationStepExecutionJournal } from "./step-execution-journal.js";
import { runJournaledEvaluation } from "./journaled-runner.js";

type Flags = Map<string, string>;

function parseFlags(args: readonly string[]): Flags {
  const flags = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (!token.startsWith("--") || token.length < 3) throw new Error("EVALUATION_ARGUMENT_INVALID");
    const key = token.slice(2);
    const value = args[index + 1];
    if (!value || value.startsWith("--") || flags.has(key)) throw new Error("EVALUATION_ARGUMENT_VALUE_INVALID");
    flags.set(key, value);
    index += 1;
  }
  return flags;
}

function required(flags: Flags, key: string): string {
  const value = flags.get(key);
  if (!value?.trim()) throw new Error("EVALUATION_ARGUMENT_REQUIRED_" + key.replace(/-/g, "_").toUpperCase());
  return value;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    throw new Error("EVALUATION_INPUT_JSON_INVALID");
  }
}

function ensureOutsideRepository(pathValue: string): string {
  if (!isAbsolute(pathValue)) throw new Error("EVALUATION_PATH_MUST_BE_ABSOLUTE");
  const requested = resolve(pathValue);
  let canonical: string;
  try {
    if (existsSync(requested)) {
      canonical = realpathSync(requested);
    } else {
      const suffix = [basename(requested)];
      let ancestor = dirname(requested);
      while (!existsSync(ancestor)) {
        const parent = dirname(ancestor);
        if (parent === ancestor) throw new Error("EVALUATION_PATH_PARENT_MUST_EXIST");
        suffix.unshift(basename(ancestor));
        ancestor = parent;
      }
      canonical = resolve(realpathSync(ancestor), ...suffix);
    }
  } catch {
    throw new Error("EVALUATION_PATH_PARENT_MUST_EXIST");
  }
  const rel = relative(realpathSync(process.cwd()), canonical);
  const insideRepository = rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
  if (insideRepository) throw new Error("EVALUATION_ARTIFACTS_MUST_BE_OUTSIDE_REPOSITORY");
  return canonical;
}

function assertPlanMatchesCurrentDataset(plan: unknown, datasetRaw: string): asserts plan is EvaluationRunPlan {
  const dataset = parseEvaluationDataset(datasetRaw);
  const expectedHash = createHash("sha256").update(datasetRaw, "utf8").digest("hex");
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) {
    throw new Error("EVALUATION_PLAN_DATASET_MISMATCH");
  }
  const value = plan as Partial<EvaluationRunPlan>;
  let expectedCases: ReturnType<typeof selectEvaluationDatasetCases>;
  try {
    if (!Array.isArray(value.cases) ||
        !value.cases.every(item => typeof item === "object" && item !== null &&
          !Array.isArray(item) && typeof (item as { id?: unknown }).id === "string")) {
      throw new Error("EVALUATION_CASE_SELECTION_INVALID");
    }
    expectedCases = selectEvaluationDatasetCases(dataset,
      (value.cases as readonly { id: string }[]).map(item => item.id));
  } catch {
    throw new Error("EVALUATION_PLAN_DATASET_MISMATCH");
  }
  if (value.schema_version !== "1.0.0" ||
      value.benchmark_id !== dataset.benchmark_id ||
      value.benchmark_version !== dataset.benchmark_version ||
      value.benchmark_sha256 !== expectedHash ||
      !Array.isArray(value.cases) ||
      !isDeepStrictEqual(value.cases, expectedCases)) {
    throw new Error("EVALUATION_PLAN_DATASET_MISMATCH");
  }
}

function containsCredentialField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsCredentialField);
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, nested]) =>
    /api[_-]?key|secret|password|credential|authorization|private[_-]?key/i.test(key) ||
    containsCredentialField(nested)
  );
}

function writeNew(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
}

function readDatasetSnapshot(directory: string): string {
  const path = resolve(directory, "benchmark-dataset.json");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) {
    throw new Error("EVALUATION_DATASET_SNAPSHOT_INVALID");
  }
  return readFileSync(path, "utf8");
}

function readDatasetSource(flags: Flags): string {
  const relativePath = flags.get("dataset-file") ?? "evaluation/agent-capability-baseline.v1.json";
  if (isAbsolute(relativePath)) throw new Error("EVALUATION_DATASET_PATH_INVALID");
  const root = realpathSync(process.cwd());
  const path = resolve(root, relativePath);
  const rel = relative(root, path);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new Error("EVALUATION_DATASET_PATH_INVALID");
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("EVALUATION_DATASET_FILE_INVALID");
  return readFileSync(path, "utf8");
}

function prepare(flags: Flags): void {
  const outputDir = ensureOutsideRepository(required(flags, "out-dir"));
  if (existsSync(outputDir)) throw new Error("EVALUATION_OUTPUT_DIRECTORY_ALREADY_EXISTS");
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  chmodSync(outputDir, 0o700);
  const datasetRaw = readDatasetSource(flags);
  let modelSettings: unknown = {};
  if (flags.has("model-settings-json")) {
    try { modelSettings = JSON.parse(required(flags, "model-settings-json")) as unknown; }
    catch { throw new Error("EVALUATION_MODEL_SETTINGS_JSON_INVALID"); }
  }
  if (typeof modelSettings !== "object" || modelSettings === null || Array.isArray(modelSettings)) {
    throw new Error("EVALUATION_MODEL_SETTINGS_INVALID");
  }
  if (containsCredentialField(modelSettings)) throw new Error("EVALUATION_MODEL_SETTINGS_MUST_NOT_CONTAIN_CREDENTIALS");
  const toolsMocked = required(flags, "tools-mocked");
  if (toolsMocked !== "true" && toolsMocked !== "false") throw new Error("EVALUATION_TOOLS_MOCKED_INVALID");
  const caseIds = flags.has("case-ids")
    ? required(flags, "case-ids").split(",").map(value => value.trim())
    : undefined;
  const routingMode = flags.get("routing-mode") ?? null;
  if (routingMode !== null && !["disabled", "automatic", "provider_pinned", "capability_pinned"].includes(routingMode)) {
    throw new Error("EVALUATION_ROUTING_MODE_INVALID");
  }
  const plan = createEvaluationRunPlan({
    datasetRaw,
    ...(caseIds === undefined ? {} : { caseIds }),
    metadata: {
      coreCommitSha: required(flags, "core-commit-sha"),
      deploymentState: required(flags, "deployment-state"),
      provider: required(flags, "provider"),
      modelId: required(flags, "model-id"),
      modelSettings: modelSettings as Record<string, unknown>,
      routingPolicyVersion: flags.get("routing-policy-version") ?? null,
      routingMode: routingMode as EvaluationRunPlan["routing_mode"],
      promptPolicyVersion: required(flags, "prompt-policy-version"),
      environment: { node: process.version, platform: process.platform, arch: process.arch },
      toolsMocked: toolsMocked === "true"
    }
  });
  writeFileSync(resolve(outputDir, "benchmark-dataset.json"), datasetRaw, { encoding: "utf8", flag: "wx", mode: 0o600 });
  writeNew(resolve(outputDir, "run-plan.json"), plan);
  writeNew(resolve(outputDir, "responses.json"), createEvaluationResponsesTemplate(plan));
  writeNew(resolve(outputDir, "review.json"), createEvaluationReviewTemplate(plan));
  process.stdout.write(JSON.stringify({
    run_id: plan.run_id,
    benchmark_version: plan.benchmark_version,
    benchmark_sha256: plan.benchmark_sha256,
    case_count: plan.cases.length,
    selected_case_ids: caseIds ?? null,
    output_directory: outputDir,
    next_step: "Provision the isolated Core, create a protected runner config outside the repository, then use the evaluation:execute command."
  }, null, 2) + "\n");
}

 
interface ProtectedRunnerConfig {
  readonly baseUrl: string;
  readonly allowedHostnames: readonly string[];
  readonly deviceToken: string;
  readonly allowedOrigin: string;
  readonly artifactDirectory: string;
}

function readProtectedRunnerConfig(pathValue: string): ProtectedRunnerConfig {
  if (!isAbsolute(pathValue)) throw new Error("EVALUATION_RUNNER_CONFIG_PATH_INVALID");
  const stat = lstatSync(pathValue);
  const currentUid = typeof process.getuid === "function" ? process.getuid() : null;
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 ||
      (currentUid !== null && stat.uid !== currentUid)) {
    throw new Error("EVALUATION_RUNNER_CONFIG_PERMISSIONS_INVALID");
  }
  const path = ensureOutsideRepository(pathValue);
  const raw = readJson(path);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("EVALUATION_RUNNER_CONFIG_INVALID");
  }
  const value = raw as Record<string, unknown>;
  if (typeof value.baseUrl !== "string" || typeof value.allowedOrigin !== "string" ||
      typeof value.deviceToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value.deviceToken) ||
      !Array.isArray(value.allowedHostnames) || value.allowedHostnames.length === 0 ||
      !value.allowedHostnames.every(item => typeof item === "string") ||
      typeof value.artifactDirectory !== "string" || !isAbsolute(value.artifactDirectory)) {
    throw new Error("EVALUATION_RUNNER_CONFIG_INVALID");
  }
  ensureOutsideRepository(value.artifactDirectory);
  return value as unknown as ProtectedRunnerConfig;
}

function writePrivateJsonAtomically(path: string, value: unknown): void {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) {
    throw new Error("EVALUATION_RESPONSES_FILE_PERMISSIONS_INVALID");
  }
  const temporary = path + ".tmp-" + randomUUID();
  const fd = openSync(temporary, "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value, null, 2) + "\n", "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
  const dirFd = openSync(dirname(path), "r");
  try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
}

function syncResponsesFromJournal(plan: EvaluationRunPlan, journal: EvaluationStepExecutionJournal, directory: string): void {
  const responsesPath = resolve(directory, "responses.json");
  const existing = readJson(responsesPath) as EvaluationResponses;
  if (existing.run_id !== plan.run_id || existing.cases.length !== plan.cases.length ||
      existing.cases.some((item, index) => item.case_id !== plan.cases[index]?.id)) {
    throw new Error("EVALUATION_RESPONSES_PLAN_MISMATCH");
  }
  const cases = plan.cases.map(item => {
    const steps = journal.caseRecord(item.id).steps;
    const final = steps[steps.length - 1]!;
    const failed = steps.find(step => step.status === "failed");
    if (failed) {
      return {
        case_id: item.id, status: "failed" as const, error_code: failed.error_code ?? "EVALUATION_STEP_FAILED",
        raw_answer_ref: "", context_manifest_ref: null, trace_refs: [],
        latency_ms: null, input_tokens: null, output_tokens: null, cost: null
      };
    }
    if (steps.every(step => step.status === "completed")) {
      if (!final.raw_answer_ref || final.trace_refs.length === 0) {
        throw new Error("EVALUATION_COMPLETED_CASE_EVIDENCE_MISSING");
      }
      const answerPath = ensureOutsideRepository(final.raw_answer_ref);
      const answerStat = lstatSync(answerPath);
      if (!answerStat.isFile() || answerStat.isSymbolicLink()) throw new Error("EVALUATION_ANSWER_ARTIFACT_INVALID");
      const answer = readJson(answerPath) as Record<string, unknown>;
      if (answer.run_id !== plan.run_id || answer.case_id !== final.step_id ||
          answer.request_id !== final.request_id || typeof answer.answer !== "string" || !answer.answer.trim()) {
        throw new Error("EVALUATION_ANSWER_ARTIFACT_IDENTITY_MISMATCH");
      }
      const traceRefs = steps.flatMap(step => step.trace_refs);
      const usages = steps.map(step => {
        if (step.trace_refs.length === 0) throw new Error("EVALUATION_COMPLETED_STEP_TRACE_MISSING");
        const tracePath = ensureOutsideRepository(step.trace_refs[0]!);
        const traceStat = lstatSync(tracePath);
        if (!traceStat.isFile() || traceStat.isSymbolicLink()) throw new Error("EVALUATION_TRACE_ARTIFACT_INVALID");
        const trace = readJson(tracePath) as Record<string, unknown>;
        if (trace.run_id !== plan.run_id || trace.case_id !== step.step_id ||
            trace.request_id !== step.request_id) throw new Error("EVALUATION_TRACE_ARTIFACT_IDENTITY_MISMATCH");
        return trace.token_usage as Record<string, unknown> | null;
      });
      const sumUsage = (key: "inputTokens" | "outputTokens"): number | null => {
        if (usages.some(usage => typeof usage?.[key] !== "number" ||
            !Number.isSafeInteger(usage[key]) || Number(usage[key]) < 0)) return null;
        return usages.reduce((sum, usage) => sum + Number(usage![key]), 0);
      };
      return {
        case_id: item.id, status: "completed" as const, raw_answer_ref: answerPath,
        context_manifest_ref: null, trace_refs: traceRefs, latency_ms: null,
        input_tokens: sumUsage("inputTokens"),
        output_tokens: sumUsage("outputTokens"),
        cost: null
      };
    }
    return {
      case_id: item.id, status: "pending" as const, raw_answer_ref: "",
      context_manifest_ref: null, trace_refs: [], latency_ms: null,
      input_tokens: null, output_tokens: null, cost: null
    };
  });
  writePrivateJsonAtomically(responsesPath, {
    schema_version: "1.0.0", run_id: plan.run_id, cases
  });
}

async function execute(flags: Flags): Promise<void> {
  const directory = ensureOutsideRepository(required(flags, "dir"));
  const plan = readJson(resolve(directory, "run-plan.json"));
  const datasetRaw = readDatasetSnapshot(directory);
  assertPlanMatchesCurrentDataset(plan, datasetRaw);
  const config = readProtectedRunnerConfig(required(flags, "config"));
  const journalPath = resolve(directory, "step-journal.json");
  const currency = required(flags, "currency");
  if (currency !== "CNY" && currency !== "USD") throw new Error("EVALUATION_CURRENCY_INVALID");
  const maxSteps = flags.has("max-steps") ? Number(required(flags, "max-steps")) : undefined;
  if (maxSteps !== undefined && (!Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > 130)) {
    throw new Error("EVALUATION_MAX_STEPS_INVALID");
  }
  const budgetLimitMicros = Number(required(flags, "budget-limit-micros"));
  const perStepReservationMicros = Number(required(flags, "per-step-reservation-micros"));
  if (!Number.isSafeInteger(budgetLimitMicros) || budgetLimitMicros <= 0 ||
      !Number.isSafeInteger(perStepReservationMicros) || perStepReservationMicros <= 0) {
    throw new Error("EVALUATION_BUDGET_INVALID");
  }
  const journal = existsSync(journalPath)
    ? EvaluationStepExecutionJournal.open(journalPath)
    : EvaluationStepExecutionJournal.create({
      path: journalPath, runId: plan.run_id, currency,
      budgetLimitMicros, perStepReservationMicros,
      cases: plan.cases.map(item => ({
        caseId: item.id, conversationId: randomUUID(),
        prompts: [...(item.setup_turns ?? []), item.prompt]
      }))
    });
  const journalSnapshot = journal.snapshot();
  if (journalSnapshot.currency !== currency ||
      journalSnapshot.budget_limit_micros !== budgetLimitMicros ||
      journalSnapshot.per_step_reservation_micros !== perStepReservationMicros) {
    throw new Error("EVALUATION_RUN_BUDGET_CONFIGURATION_MISMATCH");
  }
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: config.baseUrl,
      allowedHostnames: config.allowedHostnames,
      deviceToken: config.deviceToken,
      allowedOrigin: config.allowedOrigin,
      conversationId: journal.caseRecord(item.id).conversation_id,
      ensureConversation: true,
      artifactDirectory: resolve(config.artifactDirectory, plan.run_id),
      expectedProvider: plan.provider,
      expectedModel: plan.model_id,
      expectedCoreCommitSha: plan.core_commit_sha,
      requireEvidence: true
    }),
    ...(maxSteps === undefined ? {} : { maxSteps })
  });
  syncResponsesFromJournal(plan, journal, directory);
  const snapshot = journal.snapshot();
  process.stdout.write(JSON.stringify({
    run_id: plan.run_id,
    cases: results.length,
    completed: results.filter(item => item.status === "completed").length,
    failed: results.filter(item => item.status === "failed").length,
    indeterminate: results.filter(item => item.status === "indeterminate").length,
    pending: results.filter(item => item.status === "pending").length,
    max_steps_this_invocation: maxSteps ?? null,
    billing_status: snapshot.billing_status,
    reserved_cost_micros: snapshot.cases.flatMap(item => item.steps)
      .reduce((sum, step) => sum + (step.reserved_cost_micros ?? 0), 0),
    next_step: "Export official provider usage evidence for this exclusive run, capture it, then review and approve aggregate settlement."
  }, null, 2) + "\n");
}

function captureBilling(flags: Flags): void {
  const output = ensureOutsideRepository(required(flags, "out"));
  if (existsSync(output)) throw new Error("EVALUATION_BILLING_OUTPUT_ALREADY_EXISTS");
  const exclusive = required(flags, "exclusive-key-for-run");
  if (exclusive !== "true") throw new Error("EVALUATION_BILLING_KEY_NOT_EXCLUSIVE");
  const record = createProviderBillingEvidence({
    runId: required(flags, "run-id"),
    provider: required(flags, "provider"),
    keyFingerprintSha256: required(flags, "key-fingerprint-sha256"),
    currency: required(flags, "currency") as "CNY" | "USD",
    actualCostMicros: Number(required(flags, "actual-cost-micros")),
    billingTimezone: required(flags, "billing-timezone"),
    usageWindowStartedAt: required(flags, "usage-window-started-at"),
    usageWindowCompletedAt: required(flags, "usage-window-completed-at"),
    exportedAt: required(flags, "exported-at"),
    exclusiveKeyForRun: true,
    artifacts: [
      { kind: "usage_csv", path: required(flags, "usage-csv") },
      { kind: "official_statement", path: required(flags, "official-statement") }
    ]
  });
  writeNew(output, record);
  process.stdout.write(JSON.stringify({
    run_id: record.run_id, evidence_id: record.evidence_id,
    record_sha256: record.record_sha256, settlement_status: record.settlement_status,
    output
  }, null, 2) + "\n");
}

function reviewBilling(flags: Flags): void {
  const directory = ensureOutsideRepository(required(flags, "dir"));
  const plan = readJson(resolve(directory, "run-plan.json"));
  const datasetRaw = readDatasetSnapshot(directory);
  assertPlanMatchesCurrentDataset(plan, datasetRaw);
  const journal = EvaluationStepExecutionJournal.open(resolve(directory, "step-journal.json"));
  const evidencePath = ensureOutsideRepository(required(flags, "evidence"));
  const evidenceStat = lstatSync(evidencePath);
  if (!evidenceStat.isFile() || evidenceStat.isSymbolicLink() || (evidenceStat.mode & 0o077) !== 0) {
    throw new Error("EVALUATION_BILLING_RECORD_PERMISSIONS_INVALID");
  }
  const evidence = readJson(evidencePath) as ReturnType<typeof createProviderBillingEvidence>;
  verifyProviderBillingEvidenceArtifacts(evidence);
  const snapshot = journal.snapshot();
  if (evidence.run_id !== plan.run_id || evidence.run_id !== snapshot.run_id ||
      evidence.provider !== plan.provider || evidence.currency !== snapshot.currency ||
      evidence.settlement_status !== "pending_operator_review" ||
      Date.parse(evidence.usage_window_started_at) > Date.parse(plan.started_at) ||
      Date.parse(evidence.usage_window_completed_at) < Date.parse(snapshot.updated_at)) {
    throw new Error("EVALUATION_BILLING_EVIDENCE_RUN_MISMATCH");
  }
  const approvedRunId = required(flags, "approve-run-id");
  if (approvedRunId !== plan.run_id) throw new Error("EVALUATION_BILLING_APPROVAL_CONFIRMATION_MISMATCH");
  const settled = journal.settleRun({
    actualCostMicros: evidence.actual_cost_micros,
    evidenceSha256: evidence.record_sha256,
    evidenceRef: evidencePath,
    reviewedBy: required(flags, "reviewer"),
    reviewedAt: new Date().toISOString()
  });
  process.stdout.write(JSON.stringify({
    run_id: settled.run_id, billing_status: settled.billing_status,
    actual_cost_micros: settled.actual_cost_micros,
    evidence_sha256: settled.billing_evidence_sha256,
    reviewed_by: settled.reviewed_by
  }, null, 2) + "\n");
}
function finalize(flags: Flags): void {
  const directory = ensureOutsideRepository(required(flags, "dir"));
  const plan = readJson(resolve(directory, "run-plan.json"));
  const responses = readJson(resolve(directory, "responses.json")) as EvaluationResponses;
  const review = readJson(resolve(directory, "review.json")) as EvaluationReview;
  const datasetRaw = readDatasetSnapshot(directory);
  assertPlanMatchesCurrentDataset(plan, datasetRaw);
  let record = buildEvaluationRunRecord({ plan, responses, review, datasetRaw });
  const stepJournalPath = resolve(directory, "step-journal.json");
  if (existsSync(stepJournalPath)) {
    const settlement = EvaluationStepExecutionJournal.open(stepJournalPath).snapshot();
    if (settlement.billing_status !== "settled" || settlement.actual_cost_micros === null) {
      throw new Error("EVALUATION_BILLING_SETTLEMENT_REQUIRED");
    }
    record = {
      ...record,
      billing: {
        currency: settlement.currency,
        actual_cost_micros: settlement.actual_cost_micros,
        evidence_sha256: settlement.billing_evidence_sha256,
        evidence_ref: settlement.billing_evidence_ref,
        reviewed_by: settlement.reviewed_by,
        reviewed_at: settlement.reviewed_at
      }
    };
  }
  writeNew(resolve(directory, "run-record.json"), record);
  process.stdout.write(JSON.stringify({
    run_id: record.run_id,
    status: record.status,
    overall_score: record.overall_score,
    hard_fail_count: record.hard_fail_count,
    output: resolve(directory, "run-record.json")
  }, null, 2) + "\n");
}

function compare(flags: Flags): void {
  const baselinePath = ensureOutsideRepository(required(flags, "baseline"));
  const candidatePath = ensureOutsideRepository(required(flags, "candidate"));
  const outputPath = ensureOutsideRepository(required(flags, "out"));
  const report = compareEvaluationRunRecords(
    readJson(baselinePath) as Record<string, unknown>,
    readJson(candidatePath) as Record<string, unknown>
  );
  writeNew(outputPath, report);
  process.stdout.write(JSON.stringify({ output: outputPath, baseline_run_id: report.baseline_run_id, candidate_run_id: report.candidate_run_id }, null, 2) + "\n");
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const flags = parseFlags(args);
  if (command === "prepare") return prepare(flags);
  if (command === "execute") return execute(flags);
  if (command === "billing-capture") return captureBilling(flags);
  if (command === "billing-review") return reviewBilling(flags);
  if (command === "finalize") return finalize(flags);
  if (command === "compare") return compare(flags);
  throw new Error("EVALUATION_COMMAND_INVALID");
}

main().catch(error => {
  const message = error instanceof Error && /^[A-Z0-9_,:-]{3,160}$/.test(error.message)
    ? error.message
    : "EVALUATION_CLI_FAILED";
  process.stderr.write(message + "\n");
  process.exitCode = 1;
});
