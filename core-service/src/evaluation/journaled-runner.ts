import { createHash } from "node:crypto";
import { createEvaluationRequestId, CoreEvaluationAdapter, CoreEvaluationAdapterError, type CoreEvaluationAdapterConfig } from "./core-adapter.js";
import { EvaluationExecutionJournal } from "./execution-journal.js";
import { EvaluationStepExecutionJournal } from "./step-execution-journal.js";
import type { EvaluationDatasetCase, EvaluationRunPlan } from "./runner.js";

export interface JournaledRunnerOptions {
  readonly journal: EvaluationExecutionJournal | EvaluationStepExecutionJournal;
  readonly adapterConfigForCase: (item: EvaluationDatasetCase) => Omit<CoreEvaluationAdapterConfig, "runId" | "conversationId"> & {
    readonly conversationId: string;
  };
  /** Must return independently verified provider cost in the journal currency. */
  readonly settleActualCostMicros?: (input: {
    readonly caseId: string;
    readonly requestId: string;
    readonly phase: "completed" | "failed";
    readonly stepId?: string;
    readonly stepIndex?: number;
  }) => Promise<number>;
  /** Maximum number of new step dispatches in this invocation; recovery is always completed first. */
  readonly maxSteps?: number;
}

export interface JournaledCaseResult {
  readonly caseId: string;
  readonly status: "completed" | "failed" | "indeterminate" | "pending";
  readonly rawAnswerRef: string | null;
  readonly requestId: string | null;
  readonly errorCode: string | null;
}

function isCost(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value >= 0;
}

/**
 * Sequential, crash-resumable execution over the durable journal.
 *
 * The journal is committed before each POST. Recovery only queries an existing
 * request ID. Scripted setup/final turns use independent durable checkpoints
 * inside one immutable conversation per case; cases never share conversations.
 */

function stepPrompts(item: EvaluationDatasetCase): string[] {
  return [...(item.setup_turns ?? []), item.prompt];
}

function stepIdFor(caseId: string, index: number): string {
  return caseId + "-step-" + index;
}

async function runMultiTurnJournaledEvaluation(
  plan: EvaluationRunPlan,
  options: JournaledRunnerOptions,
  journal: EvaluationStepExecutionJournal
): Promise<readonly JournaledCaseResult[]> {
  const snapshot = journal.snapshot();
  if (snapshot.run_id !== plan.run_id || snapshot.cases.length !== plan.cases.length ||
      snapshot.cases.some((entry, index) => entry.case_id !== plan.cases[index]?.id)) {
    throw new Error("EVALUATION_STEP_JOURNAL_PLAN_MISMATCH");
  }
  const configs = new Map<string, ReturnType<JournaledRunnerOptions["adapterConfigForCase"]>>();
  const adapters = new Map<string, CoreEvaluationAdapter>();
  const conversations = new Set<string>();
  for (const item of plan.cases) {
    const config = options.adapterConfigForCase(item);
    if (!config.conversationId || config.conversationId === "shared" || conversations.has(config.conversationId)) {
      throw new Error("EVALUATION_CASE_CONVERSATION_NOT_UNIQUE");
    }
    conversations.add(config.conversationId);
    const stored = journal.caseRecord(item.id);
    if (stored.conversation_id !== config.conversationId) {
      throw new Error("EVALUATION_STEP_JOURNAL_CONVERSATION_MISMATCH");
    }
    const prompts = stepPrompts(item);
    if (stored.steps.length !== prompts.length || stored.steps.some((step, index) =>
      step.step_id !== stepIdFor(item.id, index) ||
      step.prompt_sha256 !== createHash("sha256").update(prompts[index]!, "utf8").digest("hex") ||
      step.step_index !== index || step.kind !== (index === prompts.length - 1 ? "final" : "setup"))) {
      throw new Error("EVALUATION_STEP_JOURNAL_PROMPT_MISMATCH");
    }
    if (stored.steps.some((step, index) => step.request_id !== null &&
      step.request_id !== createEvaluationRequestId(plan.run_id, step.step_id, prompts[index]!))) {
      throw new Error("EVALUATION_STEP_JOURNAL_REQUEST_ID_MISMATCH");
    }
    configs.set(item.id, config);
  }
  const adapterFor = (item: EvaluationDatasetCase): CoreEvaluationAdapter => {
    const existing = adapters.get(item.id);
    if (existing) return existing;
    const adapter = new CoreEvaluationAdapter({
      ...configs.get(item.id)!, runId: plan.run_id
    });
    adapters.set(item.id, adapter);
    return adapter;
  };
  // Provider billing is aggregated at run level. Step reservations remain held
  // until a separately reviewed official provider statement settles the run.

  // Resolve every dispatched step before considering any new work. A lost response
  // is never replayed; only the original request ID is queried.
  for (const uncertain of journal.uncertainSteps()) {
    const item = plan.cases.find(candidate => candidate.id === uncertain.case_id)!;
    const prompt = stepPrompts(item)[uncertain.step_index]!;
    try {
      const execution = await adapterFor(item).reconcileCase(uncertain.step_id, prompt);
      journal.reconcileCompleted({
        stepId: uncertain.step_id,
        rawAnswerRef: execution.rawAnswerRef, traceRefs: execution.traceRefs
      });
    } catch (error) {
      if (error instanceof CoreEvaluationAdapterError && error.outcome === "terminal_failure") {
        journal.reconcileFailed({ stepId: uncertain.step_id, errorCode: error.code });
      } else {
        return plan.cases.map(candidate => {
          const caseSteps = journal.caseRecord(candidate.id).steps;
          const pending = caseSteps.find(step => step.status === "dispatching" || step.status === "indeterminate");
          return {
            caseId: candidate.id,
            status: pending ? "indeterminate" as const :
              caseSteps.some(step => step.status === "failed") ? "failed" as const :
              caseSteps.every(step => step.status === "completed") ? "completed" as const : "pending" as const,
            rawAnswerRef: caseSteps.at(-1)?.raw_answer_ref ?? null,
            requestId: pending?.request_id ?? caseSteps.at(-1)?.request_id ?? null,
            errorCode: pending?.error_code ?? (error instanceof Error ? error.message : "EVALUATION_RECOVERY_UNKNOWN")
          };
        });
      }
    }
  }

  const maxSteps = options.maxSteps;
  if (maxSteps !== undefined && (!Number.isSafeInteger(maxSteps) || maxSteps < 1)) {
    throw new Error("EVALUATION_MAX_STEPS_INVALID");
  }
  let dispatchedSteps = 0;
  let stepLimitReached = false;
  let budgetExhausted = false;
  for (const item of plan.cases) {
    const prompts = stepPrompts(item);
    for (let index = 0; index < prompts.length; index += 1) {
      const stepId = stepIdFor(item.id, index);
      const current = journal.caseRecord(item.id).steps[index]!;
      if (current.status === "completed") continue;
      if (current.status !== "pending") break;
      if (index > 0 && journal.caseRecord(item.id).steps[index - 1]!.status !== "completed") break;
      if (maxSteps !== undefined && dispatchedSteps >= maxSteps) {
        stepLimitReached = true;
        break;
      }
      const requestId = createEvaluationRequestId(plan.run_id, stepId, prompts[index]!);
      const adapter = adapterFor(item);
      try {
        journal.beginDispatch(stepId, requestId);
        dispatchedSteps += 1;
      } catch (error) {
        if (error instanceof Error && error.message === "EVALUATION_STEP_JOURNAL_BUDGET_EXHAUSTED") {
          budgetExhausted = true;
          break;
        }
        throw error;
      }
      try {
        const execution = await adapter.executeCase(stepId, prompts[index]!);
        if (execution.requestId !== requestId) throw new Error("EVALUATION_REQUEST_ID_MISMATCH");
        journal.completeStep({
          stepId, rawAnswerRef: execution.rawAnswerRef, traceRefs: execution.traceRefs
        });
      } catch (error) {
        if (error instanceof CoreEvaluationAdapterError && error.outcome === "not_accepted") {
          journal.failConfirmedNotAccepted(stepId, error.code);
        } else if (error instanceof CoreEvaluationAdapterError && error.outcome === "terminal_failure") {
          journal.reconcileFailed({ stepId, errorCode: error.code });
        } else {
          journal.markIndeterminate(stepId,
            error instanceof Error && /^[A-Z0-9_]{3,80}$/.test(error.message)
              ? error.message : "EVALUATION_OUTCOME_UNKNOWN");
        }
        break;
      }
    }
    const steps = journal.caseRecord(item.id).steps;
    const failedIndex = steps.findIndex(step => step.status === "failed");
    if (failedIndex >= 0) {
      for (let index = failedIndex + 1; index < steps.length; index += 1) {
        const step = journal.caseRecord(item.id).steps[index]!;
        if (step.status === "pending") {
          journal.failBeforeDispatch(step.step_id, "EVALUATION_PREVIOUS_STEP_FAILED");
        }
      }
    }
    const currentSteps = journal.caseRecord(item.id).steps;
    if (currentSteps.some(step => step.status === "dispatching" || step.status === "indeterminate")) break;
    if (currentSteps.some(step => step.status === "pending") && !budgetExhausted) break;
    if (budgetExhausted || stepLimitReached) break;
  }

  if (budgetExhausted) {
    for (const item of plan.cases) {
      for (const step of journal.caseRecord(item.id).steps) {
        if (step.status === "pending") {
          journal.failBeforeDispatch(step.step_id, "EVALUATION_RUN_BUDGET_EXHAUSTED");
        }
      }
    }
  }

  return plan.cases.map(item => {
    const steps = journal.caseRecord(item.id).steps;
    const uncertain = steps.find(step => step.status === "dispatching" || step.status === "indeterminate");
    const failed = steps.find(step => step.status === "failed");
    const final = steps[steps.length - 1]!;
    return {
      caseId: item.id,
      status: uncertain ? "indeterminate" : failed ? "failed" :
        steps.every(step => step.status === "completed") ? "completed" : "pending",
      rawAnswerRef: final.raw_answer_ref,
      requestId: uncertain?.request_id ?? failed?.request_id ?? final.request_id,
      errorCode: uncertain?.error_code ?? failed?.error_code ?? null
    };
  });
}

export async function runJournaledEvaluation(
  plan: EvaluationRunPlan,
  options: JournaledRunnerOptions
): Promise<readonly JournaledCaseResult[]> {
  if (options.journal instanceof EvaluationStepExecutionJournal) {
    return runMultiTurnJournaledEvaluation(plan, options, options.journal);
  }
  const journal = options.journal;
  if (!options.settleActualCostMicros) throw new Error("EVALUATION_PER_CASE_COST_SETTLEMENT_REQUIRED");
  const initial = journal.snapshot();
  if (initial.run_id !== plan.run_id ||
      initial.cases.length !== plan.cases.length ||
      initial.cases.some((entry, index) => entry.case_id !== plan.cases[index]?.id)) {
    throw new Error("EVALUATION_JOURNAL_PLAN_MISMATCH");
  }
  if (plan.cases.some(item => (item.setup_turns?.length ?? 0) > 0)) {
    throw new Error("EVALUATION_SETUP_TURNS_REQUIRE_STEP_JOURNAL");
  }

  const results = new Map<string, JournaledCaseResult>();
  const adapters = new Map<string, CoreEvaluationAdapter>();
  const configs = new Map<string, ReturnType<JournaledRunnerOptions["adapterConfigForCase"]>>();
  for (const item of plan.cases) configs.set(item.id, options.adapterConfigForCase(item));
  const conversationIds = new Set<string>();
  for (const item of plan.cases) {
    const conversationId = configs.get(item.id)?.conversationId;
    if (!conversationId || conversationId === "shared") {
      throw new Error("EVALUATION_CASE_CONVERSATION_REQUIRED");
    }
    if (conversationIds.has(conversationId)) {
      throw new Error("EVALUATION_CASE_CONVERSATION_NOT_UNIQUE");
    }
    conversationIds.add(conversationId);
  }
  const adapterFor = (item: EvaluationDatasetCase): CoreEvaluationAdapter => {
    const cached = adapters.get(item.id);
    if (cached) return cached;
    const config = configs.get(item.id)!;
    const adapter = new CoreEvaluationAdapter({ ...config, runId: plan.run_id });
    adapters.set(item.id, adapter);
    return adapter;
  };
  const record = (caseId: string): JournaledCaseResult => {
    const item = journal.snapshot().cases.find(entry => entry.case_id === caseId)!;
    const result: JournaledCaseResult = {
      caseId, status: item.status === "dispatching" ? "indeterminate" : item.status,
      rawAnswerRef: item.raw_answer_ref, requestId: item.request_id, errorCode: item.error_code
    };
    results.set(caseId, result);
    return result;
  };
  const settleCost = options.settleActualCostMicros;
  if (!settleCost) throw new Error("EVALUATION_PER_CASE_COST_SETTLEMENT_REQUIRED");
  const settle = async (caseId: string, requestId: string, phase: "completed" | "failed") => {
    const amount = await settleCost({ caseId, requestId, phase });
    if (!isCost(amount)) throw new Error("EVALUATION_COST_EVIDENCE_INVALID");
    return amount;
  };

  // Recover all uncertain requests first. Never issue another POST for these cases.
  for (const uncertain of journal.uncertainCases()) {
    const item = plan.cases.find(candidate => candidate.id === uncertain.case_id)!;
    try {
      const execution = await adapterFor(item).reconcileCase(item.id, item.prompt);
      const actualCostMicros = await settle(item.id, execution.requestId, "completed");
      journal.reconcileCompleted({
        caseId: item.id, actualCostMicros,
        rawAnswerRef: execution.rawAnswerRef, traceRefs: execution.traceRefs
      });
    } catch (error) {
      if (error instanceof CoreEvaluationAdapterError && error.outcome === "terminal_failure") {
        try {
          const actualCostMicros = await settle(item.id, uncertain.request_id!, "failed");
          journal.reconcileFailed({
            caseId: item.id, actualCostMicros, errorCode: error.code
          });
        } catch {
          results.set(item.id, {
            caseId: item.id, status: "indeterminate", rawAnswerRef: null,
            requestId: uncertain.request_id, errorCode: "EVALUATION_COST_SETTLEMENT_UNAVAILABLE"
          });
          return [...plan.cases.map(candidate => results.get(candidate.id) ?? record(candidate.id))];
        }
      } else {
        results.set(item.id, {
          caseId: item.id, status: "indeterminate", rawAnswerRef: null,
          requestId: uncertain.request_id, errorCode: error instanceof Error ? error.message : "EVALUATION_RECOVERY_UNKNOWN"
        });
        return [...plan.cases.map(candidate => results.get(candidate.id) ?? record(candidate.id))];
      }
    }
  }

  for (const item of plan.cases) {
    const current = journal.snapshot().cases.find(entry => entry.case_id === item.id)!;
    if (current.status !== "pending") {
      record(item.id);
      continue;
    }
    const requestId = createEvaluationRequestId(plan.run_id, item.id, item.prompt);
    // Validate the isolated target and artifact path before reserving budget or recording dispatch intent.
    const adapter = adapterFor(item);
    try {
      journal.beginDispatch(item.id, requestId);
    } catch (error) {
      if (error instanceof Error && error.message === "EVALUATION_JOURNAL_BUDGET_EXHAUSTED") {
        results.set(item.id, {
          caseId: item.id, status: "pending", rawAnswerRef: null,
          requestId: null, errorCode: "EVALUATION_BUDGET_EXHAUSTED"
        });
        break;
      }
      throw error;
    }
    try {
      const execution = await adapter.executeCase(item.id, item.prompt);
      if (execution.requestId !== requestId) throw new Error("EVALUATION_REQUEST_ID_MISMATCH");
      const actualCostMicros = await settle(item.id, requestId, "completed");
      journal.completeCase({
        caseId: item.id, actualCostMicros,
        rawAnswerRef: execution.rawAnswerRef, traceRefs: execution.traceRefs
      });
      record(item.id);
    } catch (error) {
      if (error instanceof CoreEvaluationAdapterError && error.outcome === "not_accepted") {
        journal.failConfirmedNotAccepted(item.id, error.code);
        record(item.id);
        continue;
      }
      journal.markIndeterminate(
        item.id,
        error instanceof Error && /^[A-Z0-9_]{3,80}$/.test(error.message)
          ? error.message : "EVALUATION_OUTCOME_UNKNOWN"
      );
      results.set(item.id, {
        caseId: item.id, status: "indeterminate", rawAnswerRef: null,
        requestId, errorCode: "EVALUATION_OUTCOME_UNKNOWN"
      });
      break;
    }
  }
  return plan.cases.map(item => results.get(item.id) ?? record(item.id));
}
