import { createEvaluationRequestId, CoreEvaluationAdapter, CoreEvaluationAdapterError, type CoreEvaluationAdapterConfig } from "./core-adapter.js";
import { EvaluationExecutionJournal } from "./execution-journal.js";
import type { EvaluationDatasetCase, EvaluationRunPlan } from "./runner.js";

export interface JournaledRunnerOptions {
  readonly journal: EvaluationExecutionJournal;
  readonly adapterConfigForCase: (item: EvaluationDatasetCase) => Omit<CoreEvaluationAdapterConfig, "runId" | "conversationId"> & {
    readonly conversationId: string;
  };
  /** Must return independently verified provider cost in the journal currency. */
  readonly settleActualCostMicros: (input: {
    readonly caseId: string;
    readonly requestId: string;
    readonly phase: "completed" | "failed";
  }) => Promise<number>;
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
 * request ID. Setup-turn datasets are deliberately rejected until the journal
 * schema can checkpoint every turn independently; they must never be flattened
 * into one request or share another case's conversation.
 */
export async function runJournaledEvaluation(
  plan: EvaluationRunPlan,
  options: JournaledRunnerOptions
): Promise<readonly JournaledCaseResult[]> {
  const journal = options.journal;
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
  const settle = async (caseId: string, requestId: string, phase: "completed" | "failed") => {
    const amount = await options.settleActualCostMicros({ caseId, requestId, phase });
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
