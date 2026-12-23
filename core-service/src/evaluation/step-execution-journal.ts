import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export type EvaluationStepStatus =
  | "pending" | "dispatching" | "indeterminate" | "completed" | "failed";

export interface EvaluationStepRecord {
  readonly step_id: string;
  readonly case_id: string;
  readonly step_index: number;
  readonly kind: "setup" | "final";
  readonly prompt_sha256: string;
  readonly status: EvaluationStepStatus;
  readonly request_id: string | null;
  readonly reserved_cost_micros: number | null;
  readonly actual_cost_micros: number | null;
  readonly raw_answer_ref: string | null;
  readonly trace_refs: readonly string[];
  readonly error_code: string | null;
}

export interface EvaluationStepCaseRecord {
  readonly case_id: string;
  readonly conversation_id: string;
  readonly steps: readonly EvaluationStepRecord[];
}

export interface EvaluationStepJournalDocument {
  readonly schema_version: "1.0.0";
  readonly run_id: string;
  readonly currency: "CNY" | "USD";
  readonly budget_limit_micros: number;
  readonly per_step_reservation_micros: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly cases: readonly EvaluationStepCaseRecord[];
}

function safeInteger(value: number, code: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(code);
}
function safeId(value: string, code: string): void {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) throw new Error(code);
}
function promptHash(prompt: string): string {
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 32_000) {
    throw new Error("EVALUATION_STEP_PROMPT_INVALID");
  }
  return createHash("sha256").update(prompt, "utf8").digest("hex");
}

function validate(value: unknown): EvaluationStepJournalDocument {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("EVALUATION_STEP_JOURNAL_DOCUMENT_INVALID");
  }
  const doc = value as EvaluationStepJournalDocument;
  if (doc.schema_version !== "1.0.0" || typeof doc.run_id !== "string" || !doc.run_id.trim() ||
      doc.run_id.length > 128 || !Number.isFinite(Date.parse(doc.created_at)) ||
      !Number.isFinite(Date.parse(doc.updated_at)) ||
      (doc.currency !== "CNY" && doc.currency !== "USD") ||
      !Array.isArray(doc.cases) || doc.cases.length === 0) {
    throw new Error("EVALUATION_STEP_JOURNAL_DOCUMENT_INVALID");
  }
  safeInteger(doc.budget_limit_micros, "EVALUATION_STEP_JOURNAL_BUDGET_INVALID");
  safeInteger(doc.per_step_reservation_micros, "EVALUATION_STEP_JOURNAL_RESERVATION_INVALID");
  if (doc.per_step_reservation_micros === 0 ||
      doc.per_step_reservation_micros > doc.budget_limit_micros) {
    throw new Error("EVALUATION_STEP_JOURNAL_RESERVATION_INVALID");
  }
  const caseIds = new Set<string>(), conversationIds = new Set<string>(), stepIds = new Set<string>(), requestIds = new Set<string>();
  let accounted = 0;
  for (const item of doc.cases) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("EVALUATION_STEP_JOURNAL_CASE_INVALID");
    safeId(item.case_id, "EVALUATION_STEP_JOURNAL_CASE_ID_INVALID");
    safeId(item.conversation_id, "EVALUATION_STEP_JOURNAL_CONVERSATION_ID_INVALID");
    if (caseIds.has(item.case_id) || conversationIds.has(item.conversation_id) || !Array.isArray(item.steps) || item.steps.length === 0) {
      throw new Error("EVALUATION_STEP_JOURNAL_CASE_DUPLICATE_OR_EMPTY");
    }
    caseIds.add(item.case_id); conversationIds.add(item.conversation_id);
    for (let index = 0; index < item.steps.length; index += 1) {
      const step = item.steps[index]!;
      if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("EVALUATION_STEP_JOURNAL_STEP_INVALID");
      safeId(step.step_id, "EVALUATION_STEP_JOURNAL_STEP_ID_INVALID");
      if (step.case_id !== item.case_id || step.step_index !== index ||
          (step.kind !== "setup" && step.kind !== "final") ||
          (index === item.steps.length - 1) !== (step.kind === "final") ||
          !/^[a-f0-9]{64}$/.test(step.prompt_sha256) ||
          stepIds.has(step.step_id) ||
          !["pending", "dispatching", "indeterminate", "completed", "failed"].includes(step.status)) {
        throw new Error("EVALUATION_STEP_JOURNAL_STEP_INVALID");
      }
      stepIds.add(step.step_id);
      if (step.request_id !== null) {
        safeId(step.request_id, "EVALUATION_STEP_JOURNAL_REQUEST_ID_INVALID");
        if (requestIds.has(step.request_id)) throw new Error("EVALUATION_STEP_JOURNAL_REQUEST_ID_DUPLICATE");
        requestIds.add(step.request_id);
      }
      if (step.reserved_cost_micros !== null) {
        safeInteger(step.reserved_cost_micros, "EVALUATION_STEP_JOURNAL_RESERVATION_INVALID");
        if (step.reserved_cost_micros > doc.per_step_reservation_micros) throw new Error("EVALUATION_STEP_JOURNAL_RESERVATION_INVALID");
      }
      if (step.actual_cost_micros !== null) {
        safeInteger(step.actual_cost_micros, "EVALUATION_STEP_JOURNAL_COST_INVALID");
        if (step.actual_cost_micros > doc.per_step_reservation_micros) throw new Error("EVALUATION_STEP_JOURNAL_COST_EXCEEDS_RESERVATION");
      }
      if (step.reserved_cost_micros !== null && step.actual_cost_micros !== null) throw new Error("EVALUATION_STEP_JOURNAL_COST_STATE_INVALID");
      accounted += step.actual_cost_micros ?? step.reserved_cost_micros ?? 0;
      if (!Number.isSafeInteger(accounted)) throw new Error("EVALUATION_STEP_JOURNAL_BUDGET_INVALID");
      if (!Array.isArray(step.trace_refs) || !step.trace_refs.every((ref: unknown) => typeof ref === "string" && ref.length > 0)) {
        throw new Error("EVALUATION_STEP_JOURNAL_TRACE_INVALID");
      }
      if ((step.status === "dispatching" || step.status === "indeterminate") &&
          (step.request_id === null || step.reserved_cost_micros === null || step.actual_cost_micros !== null)) {
        throw new Error("EVALUATION_STEP_JOURNAL_UNCERTAIN_INVALID");
      }
      if (step.status === "pending" &&
          (step.request_id !== null || step.reserved_cost_micros !== null || step.actual_cost_micros !== null)) {
        throw new Error("EVALUATION_STEP_JOURNAL_PENDING_INVALID");
      }
      if (step.status === "completed" &&
          (step.request_id === null || step.reserved_cost_micros !== null ||
           step.actual_cost_micros === null || !step.raw_answer_ref?.trim())) {
        throw new Error("EVALUATION_STEP_JOURNAL_COMPLETED_INVALID");
      }
      if (step.status === "failed" &&
          (step.reserved_cost_micros !== null ||
           (step.request_id === null && step.actual_cost_micros !== null) ||
           (step.request_id !== null && step.actual_cost_micros === null))) {
        throw new Error("EVALUATION_STEP_JOURNAL_FAILED_INVALID");
      }
    }
  }
  if (accounted > doc.budget_limit_micros) throw new Error("EVALUATION_STEP_JOURNAL_BUDGET_EXCEEDED");
  return doc;
}

/** One durable journal owns the entire run budget and every turn checkpoint. */
export class EvaluationStepExecutionJournal {
  private document: EvaluationStepJournalDocument;
  private constructor(private readonly path: string, document: EvaluationStepJournalDocument) {
    this.document = validate(document);
  }

  static create(input: {
    path: string; runId: string; currency: "CNY" | "USD";
    budgetLimitMicros: number; perStepReservationMicros: number;
    cases: readonly { caseId: string; conversationId: string; prompts: readonly string[] }[];
  }): EvaluationStepExecutionJournal {
    const path = this.validatePath(input.path);
    if (existsSync(path)) throw new Error("EVALUATION_STEP_JOURNAL_ALREADY_EXISTS");
    safeId(input.runId, "EVALUATION_STEP_JOURNAL_RUN_ID_INVALID");
    safeInteger(input.budgetLimitMicros, "EVALUATION_STEP_JOURNAL_BUDGET_INVALID");
    safeInteger(input.perStepReservationMicros, "EVALUATION_STEP_JOURNAL_RESERVATION_INVALID");
    if (input.perStepReservationMicros === 0 || input.perStepReservationMicros > input.budgetLimitMicros) {
      throw new Error("EVALUATION_STEP_JOURNAL_RESERVATION_INVALID");
    }
    const cases = input.cases.map(item => {
      safeId(item.caseId, "EVALUATION_STEP_JOURNAL_CASE_ID_INVALID");
      safeId(item.conversationId, "EVALUATION_STEP_JOURNAL_CONVERSATION_ID_INVALID");
      if (!Array.isArray(item.prompts) || item.prompts.length === 0) throw new Error("EVALUATION_STEP_JOURNAL_PROMPTS_INVALID");
      return {
        case_id: item.caseId, conversation_id: item.conversationId,
        steps: item.prompts.map((prompt, index) => ({
          step_id: item.caseId + "-step-" + index,
          case_id: item.caseId, step_index: index,
          kind: (index === item.prompts.length - 1 ? "final" : "setup") as "setup" | "final",
          prompt_sha256: promptHash(prompt), status: "pending" as const,
          request_id: null, reserved_cost_micros: null, actual_cost_micros: null,
          raw_answer_ref: null, trace_refs: [], error_code: null
        }))
      };
    });
    const now = new Date().toISOString();
    const doc: EvaluationStepJournalDocument = {
      schema_version: "1.0.0", run_id: input.runId, currency: input.currency,
      budget_limit_micros: input.budgetLimitMicros,
      per_step_reservation_micros: input.perStepReservationMicros,
      created_at: now, updated_at: now, cases
    };
    const journal = new EvaluationStepExecutionJournal(path, doc);
    journal.persist(doc, true);
    return journal;
  }

  static open(path: string): EvaluationStepExecutionJournal {
    const canonical = this.validatePath(path);
    if (!existsSync(canonical)) throw new Error("EVALUATION_STEP_JOURNAL_NOT_FOUND");
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(canonical, "utf8")) as unknown; }
    catch { throw new Error("EVALUATION_STEP_JOURNAL_READ_FAILED"); }
    return new EvaluationStepExecutionJournal(canonical, validate(parsed));
  }

  private static validatePath(pathValue: string): string {
    if (!isAbsolute(pathValue)) throw new Error("EVALUATION_STEP_JOURNAL_PATH_MUST_BE_ABSOLUTE");
    const path = resolve(pathValue), parent = realpathSync(dirname(path));
    const canonical = existsSync(path) ? realpathSync(path) : resolve(parent, path.slice(dirname(path).length + 1));
    const repository = realpathSync(process.cwd()), rel = relative(repository, canonical);
    if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))) {
      throw new Error("EVALUATION_STEP_JOURNAL_MUST_BE_OUTSIDE_REPOSITORY");
    }
    return canonical;
  }

  snapshot(): EvaluationStepJournalDocument { return structuredClone(this.document); }
  uncertainSteps(): EvaluationStepRecord[] {
    return this.document.cases.flatMap(item => item.steps)
      .filter(step => step.status === "dispatching" || step.status === "indeterminate")
      .map(step => structuredClone(step));
  }
  pendingSteps(): EvaluationStepRecord[] {
    return this.document.cases.flatMap(item => item.steps)
      .filter(step => step.status === "pending").map(step => structuredClone(step));
  }
  caseRecord(caseId: string): EvaluationStepCaseRecord {
    const item = this.document.cases.find(candidate => candidate.case_id === caseId);
    if (!item) throw new Error("EVALUATION_STEP_JOURNAL_CASE_NOT_FOUND");
    return structuredClone(item);
  }

  beginDispatch(stepId: string, requestId: string): EvaluationStepRecord {
    safeId(requestId, "EVALUATION_STEP_JOURNAL_REQUEST_ID_INVALID");
    const current = this.requireStep(stepId);
    if (current.status !== "pending") throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_PENDING");
    if (this.document.cases.some(item => item.steps.some(step => step.request_id === requestId))) {
      throw new Error("EVALUATION_STEP_JOURNAL_REQUEST_ID_DUPLICATE");
    }
    if (this.accountedMicros() + this.document.per_step_reservation_micros > this.document.budget_limit_micros) {
      throw new Error("EVALUATION_STEP_JOURNAL_BUDGET_EXHAUSTED");
    }
    return this.updateStep(stepId, { ...current, status: "dispatching", request_id: requestId,
      reserved_cost_micros: this.document.per_step_reservation_micros });
  }

  completeStep(input: { stepId: string; actualCostMicros: number; rawAnswerRef: string; traceRefs?: readonly string[] }): EvaluationStepRecord {
    const current = this.requireStep(input.stepId);
    if (current.status !== "dispatching" || current.reserved_cost_micros === null) throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_DISPATCHING");
    return this.settleCompleted(input, current);
  }
  reconcileCompleted(input: { stepId: string; actualCostMicros: number; rawAnswerRef: string; traceRefs?: readonly string[] }): EvaluationStepRecord {
    const current = this.requireStep(input.stepId);
    if (!["dispatching", "indeterminate"].includes(current.status) || current.reserved_cost_micros === null) throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_UNCERTAIN");
    return this.settleCompleted(input, current);
  }
  private settleCompleted(input: { stepId: string; actualCostMicros: number; rawAnswerRef: string; traceRefs?: readonly string[] }, current: EvaluationStepRecord): EvaluationStepRecord {
    safeInteger(input.actualCostMicros, "EVALUATION_STEP_JOURNAL_COST_INVALID");
    if (!input.rawAnswerRef.trim()) throw new Error("EVALUATION_STEP_JOURNAL_RAW_ANSWER_REQUIRED");
    if (input.actualCostMicros > current.reserved_cost_micros!) throw new Error("EVALUATION_STEP_JOURNAL_COST_EXCEEDS_RESERVATION");
    return this.updateStep(input.stepId, { ...current, status: "completed", reserved_cost_micros: null,
      actual_cost_micros: input.actualCostMicros, raw_answer_ref: input.rawAnswerRef,
      trace_refs: [...(input.traceRefs ?? [])] });
  }
  markIndeterminate(stepId: string, errorCode: string): EvaluationStepRecord {
    const current = this.requireStep(stepId);
    if (current.status !== "dispatching") throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_DISPATCHING");
    return this.updateStep(stepId, { ...current, status: "indeterminate", error_code: errorCode });
  }
  failConfirmedNotAccepted(stepId: string, errorCode: string): EvaluationStepRecord {
    const current = this.requireStep(stepId);
    if (current.status !== "dispatching" || current.request_id === null || current.reserved_cost_micros === null) {
      throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_DISPATCHING");
    }
    return this.updateStep(stepId, { ...current, status: "failed", reserved_cost_micros: null,
      actual_cost_micros: 0, error_code: errorCode });
  }
  failBeforeDispatch(stepId: string, errorCode: string): EvaluationStepRecord {
    const current = this.requireStep(stepId);
    if (current.status !== "pending") throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_PENDING");
    return this.updateStep(stepId, { ...current, status: "failed", error_code: errorCode });
  }
  reconcileFailed(input: { stepId: string; actualCostMicros: number; errorCode: string }): EvaluationStepRecord {
    const current = this.requireStep(input.stepId);
    if (!["dispatching", "indeterminate"].includes(current.status) || current.reserved_cost_micros === null) {
      throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_UNCERTAIN");
    }
    safeInteger(input.actualCostMicros, "EVALUATION_STEP_JOURNAL_COST_INVALID");
    if (input.actualCostMicros > current.reserved_cost_micros) throw new Error("EVALUATION_STEP_JOURNAL_COST_EXCEEDS_RESERVATION");
    return this.updateStep(input.stepId, { ...current, status: "failed", reserved_cost_micros: null,
      actual_cost_micros: input.actualCostMicros, error_code: input.errorCode });
  }

  private requireStep(stepId: string): EvaluationStepRecord {
    for (const item of this.document.cases) {
      const step = item.steps.find(candidate => candidate.step_id === stepId);
      if (step) return step;
    }
    throw new Error("EVALUATION_STEP_JOURNAL_STEP_NOT_FOUND");
  }
  private updateStep(stepId: string, replacement: EvaluationStepRecord): EvaluationStepRecord {
    const next: EvaluationStepJournalDocument = { ...this.document, updated_at: new Date().toISOString(),
      cases: this.document.cases.map(item => ({ ...item, steps: item.steps.map(step => step.step_id === stepId ? replacement : step) })) };
    this.persist(next);
    return structuredClone(this.requireStep(stepId));
  }
  private accountedMicros(): number {
    return this.document.cases.reduce((sum, item) => sum + item.steps.reduce((sub, step) =>
      sub + (step.actual_cost_micros ?? step.reserved_cost_micros ?? 0), 0), 0);
  }
  private persist(next: EvaluationStepJournalDocument, exclusive = false): void {
    const validated = validate(next), lock = this.path + ".lock";
    try { mkdirSync(lock, { mode: 0o700 }); } catch { throw new Error("EVALUATION_STEP_JOURNAL_LOCKED"); }
    const temporary = this.path + ".tmp-" + randomUUID();
    let fd: number | undefined;
    try {
      fd = openSync(temporary, "wx", 0o600);
      writeFileSync(fd, JSON.stringify(validated, null, 2) + "\n", "utf8");
      fsyncSync(fd); closeSync(fd); fd = undefined;
      if (exclusive && existsSync(this.path)) throw new Error("EVALUATION_STEP_JOURNAL_ALREADY_EXISTS");
      if (!exclusive) {
        let disk: unknown;
        try { disk = JSON.parse(readFileSync(this.path, "utf8")) as unknown; }
        catch { throw new Error("EVALUATION_STEP_JOURNAL_CONCURRENT_MODIFICATION"); }
        if (JSON.stringify(validate(disk)) !== JSON.stringify(this.document)) throw new Error("EVALUATION_STEP_JOURNAL_CONCURRENT_MODIFICATION");
      }
      renameSync(temporary, this.path);
      const dirFd = openSync(dirname(this.path), "r");
      try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
      this.document = validated;
    } catch (error) {
      if (fd !== undefined) closeSync(fd);
      try { rmSync(temporary, { force: true }); } catch { /* best effort */ }
      if (error instanceof Error && ["EVALUATION_STEP_JOURNAL_ALREADY_EXISTS", "EVALUATION_STEP_JOURNAL_CONCURRENT_MODIFICATION"].includes(error.message)) throw error;
      throw new Error("EVALUATION_STEP_JOURNAL_PERSIST_FAILED");
    } finally {
      try { rmSync(lock, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
}
