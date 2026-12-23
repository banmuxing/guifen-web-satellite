import { randomUUID } from "node:crypto";
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export type EvaluationJournalStatus =
  | "pending" | "dispatching" | "completed" | "failed" | "indeterminate";

export interface EvaluationJournalCase {
  readonly case_id: string;
  readonly status: EvaluationJournalStatus;
  readonly request_id: string | null;
  readonly reserved_cost_micros: number | null;
  readonly actual_cost_micros: number | null;
  readonly raw_answer_ref: string | null;
  readonly trace_refs: readonly string[];
  readonly error_code: string | null;
}

export interface EvaluationJournalDocument {
  readonly schema_version: "1.0.0";
  readonly run_id: string;
  readonly currency: "CNY" | "USD";
  readonly budget_limit_micros: number;
  readonly per_case_reservation_micros: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly cases: readonly EvaluationJournalCase[];
}

function assertSafeInteger(value: number, code: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(code);
}

function assertCaseId(value: string): void {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) throw new Error("EVALUATION_JOURNAL_CASE_ID_INVALID");
}

function assertRequestId(value: string): void {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) throw new Error("EVALUATION_JOURNAL_REQUEST_ID_INVALID");
}

function validateDocument(value: unknown): EvaluationJournalDocument {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("EVALUATION_JOURNAL_DOCUMENT_INVALID");
  }
  const doc = value as EvaluationJournalDocument;
  if (doc.schema_version !== "1.0.0" || typeof doc.run_id !== "string" ||
      !doc.run_id.trim() || doc.run_id.length > 128 ||
      !Number.isFinite(Date.parse(doc.created_at)) ||
      !Number.isFinite(Date.parse(doc.updated_at)) ||
      (doc.currency !== "CNY" && doc.currency !== "USD") ||
      !Array.isArray(doc.cases) || doc.cases.length === 0) {
    throw new Error("EVALUATION_JOURNAL_DOCUMENT_INVALID");
  }
  assertSafeInteger(doc.budget_limit_micros, "EVALUATION_JOURNAL_BUDGET_INVALID");
  assertSafeInteger(doc.per_case_reservation_micros, "EVALUATION_JOURNAL_RESERVATION_INVALID");
  if (doc.per_case_reservation_micros === 0 ||
      doc.per_case_reservation_micros > doc.budget_limit_micros) {
    throw new Error("EVALUATION_JOURNAL_RESERVATION_INVALID");
  }
  const ids = new Set<string>();
  const requestIds = new Set<string>();
  let committedAndReserved = 0;
  for (const rawItem of doc.cases) {
    if (typeof rawItem !== "object" || rawItem === null || Array.isArray(rawItem)) {
      throw new Error("EVALUATION_JOURNAL_CASE_INVALID");
    }
    const item = rawItem as EvaluationJournalCase;
    assertCaseId(item.case_id);
    if (ids.has(item.case_id)) throw new Error("EVALUATION_JOURNAL_CASE_DUPLICATE");
    ids.add(item.case_id);
    if (!["pending", "dispatching", "completed", "failed", "indeterminate"].includes(item.status)) {
      throw new Error("EVALUATION_JOURNAL_STATUS_INVALID");
    }
    if (item.request_id !== null) {
      assertRequestId(item.request_id);
      if (requestIds.has(item.request_id)) throw new Error("EVALUATION_JOURNAL_REQUEST_ID_DUPLICATE");
      requestIds.add(item.request_id);
    }
    if (item.reserved_cost_micros !== null) {
      assertSafeInteger(item.reserved_cost_micros, "EVALUATION_JOURNAL_RESERVATION_INVALID");
      if (item.reserved_cost_micros > doc.per_case_reservation_micros) {
        throw new Error("EVALUATION_JOURNAL_RESERVATION_INVALID");
      }
    }
    if (item.actual_cost_micros !== null) {
      assertSafeInteger(item.actual_cost_micros, "EVALUATION_JOURNAL_COST_INVALID");
      if (item.actual_cost_micros > doc.per_case_reservation_micros) {
        throw new Error("EVALUATION_JOURNAL_COST_EXCEEDS_RESERVATION");
      }
    }
    if (item.reserved_cost_micros !== null && item.actual_cost_micros !== null) {
      throw new Error("EVALUATION_JOURNAL_CASE_COST_STATE_INVALID");
    }
    committedAndReserved += item.actual_cost_micros ?? item.reserved_cost_micros ?? 0;
    if (!Number.isSafeInteger(committedAndReserved)) {
      throw new Error("EVALUATION_JOURNAL_BUDGET_INVALID");
    }
    if (!Array.isArray(item.trace_refs) || !item.trace_refs.every((ref: unknown) => typeof ref === "string" && ref.length > 0)) {
      throw new Error("EVALUATION_JOURNAL_TRACE_INVALID");
    }
    if ((item.status === "dispatching" || item.status === "indeterminate") &&
        (item.request_id === null || item.reserved_cost_micros === null ||
         item.actual_cost_micros !== null)) {
      throw new Error("EVALUATION_JOURNAL_UNCERTAIN_CASE_INVALID");
    }
    if (item.status === "pending" &&
        (item.request_id !== null || item.reserved_cost_micros !== null || item.actual_cost_micros !== null)) {
      throw new Error("EVALUATION_JOURNAL_PENDING_CASE_INVALID");
    }
    if (item.status === "completed" &&
        (item.request_id === null || item.actual_cost_micros === null ||
         item.reserved_cost_micros !== null || !item.raw_answer_ref)) {
      throw new Error("EVALUATION_JOURNAL_COMPLETED_CASE_INVALID");
    }
    if (item.status === "failed" &&
        (item.reserved_cost_micros !== null ||
         (item.request_id === null && item.actual_cost_micros !== null) ||
         (item.request_id !== null && item.actual_cost_micros === null))) {
      throw new Error("EVALUATION_JOURNAL_FAILED_CASE_INVALID");
    }
    if (item.status === "completed" &&
        item.actual_cost_micros !== null &&
        item.actual_cost_micros > doc.per_case_reservation_micros) {
      throw new Error("EVALUATION_JOURNAL_COST_EXCEEDS_RESERVATION");
    }
  }
  if (committedAndReserved > doc.budget_limit_micros) {
    throw new Error("EVALUATION_JOURNAL_BUDGET_EXCEEDED");
  }
  return doc;
}

/**
 * Durable local journal for evaluation dispatch.
 *
 * beginDispatch() fsyncs the request ID and maximum cost reservation before the
 * caller may contact Core. A process restart must treat "dispatching" as
 * uncertain; this module intentionally offers no API to dispatch it again.
 */
export class EvaluationExecutionJournal {
  private document: EvaluationJournalDocument;

  private constructor(private readonly path: string, document: EvaluationJournalDocument) {
    this.document = validateDocument(document);
  }

  static create(input: {
    path: string;
    runId: string;
    caseIds: readonly string[];
    currency: "CNY" | "USD";
    budgetLimitMicros: number;
    perCaseReservationMicros: number;
  }): EvaluationExecutionJournal {
    const path = EvaluationExecutionJournal.validatePath(input.path);
    if (existsSync(path)) throw new Error("EVALUATION_JOURNAL_ALREADY_EXISTS");
    if (!input.runId.trim() || input.runId.length > 128) throw new Error("EVALUATION_JOURNAL_RUN_ID_INVALID");
    assertSafeInteger(input.budgetLimitMicros, "EVALUATION_JOURNAL_BUDGET_INVALID");
    assertSafeInteger(input.perCaseReservationMicros, "EVALUATION_JOURNAL_RESERVATION_INVALID");
    if (input.perCaseReservationMicros === 0 || input.perCaseReservationMicros > input.budgetLimitMicros) {
      throw new Error("EVALUATION_JOURNAL_RESERVATION_INVALID");
    }
    const cases = input.caseIds.map(case_id => {
      assertCaseId(case_id);
      return {
        case_id, status: "pending" as const, request_id: null,
        reserved_cost_micros: null, actual_cost_micros: null,
        raw_answer_ref: null, trace_refs: [], error_code: null
      };
    });
    if (new Set(cases.map(item => item.case_id)).size !== cases.length || cases.length === 0) {
      throw new Error("EVALUATION_JOURNAL_CASE_SET_INVALID");
    }
    const now = new Date().toISOString();
    const doc: EvaluationJournalDocument = {
      schema_version: "1.0.0", run_id: input.runId, currency: input.currency,
      budget_limit_micros: input.budgetLimitMicros,
      per_case_reservation_micros: input.perCaseReservationMicros,
      created_at: now, updated_at: now, cases
    };
    const journal = new EvaluationExecutionJournal(path, doc);
    journal.persist(doc, true);
    return journal;
  }

  static open(pathValue: string): EvaluationExecutionJournal {
    const path = EvaluationExecutionJournal.validatePath(pathValue);
    if (!existsSync(path)) throw new Error("EVALUATION_JOURNAL_NOT_FOUND");
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(path, "utf8")) as unknown; }
    catch { throw new Error("EVALUATION_JOURNAL_READ_FAILED"); }
    return new EvaluationExecutionJournal(path, validateDocument(parsed));
  }

  private static validatePath(pathValue: string): string {
    if (!isAbsolute(pathValue)) throw new Error("EVALUATION_JOURNAL_PATH_MUST_BE_ABSOLUTE");
    const path = resolve(pathValue);
    const parent = realpathSync(dirname(path));
    const canonical = existsSync(path) ? realpathSync(path) : resolve(parent, path.slice(dirname(path).length + 1));
    const repository = realpathSync(process.cwd());
    const rel = relative(repository, canonical);
    if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))) {
      throw new Error("EVALUATION_JOURNAL_MUST_BE_OUTSIDE_REPOSITORY");
    }
    return canonical;
  }

  snapshot(): EvaluationJournalDocument {
    return structuredClone(this.document);
  }

  pendingCaseIds(): string[] {
    return this.document.cases.filter(item => item.status === "pending").map(item => item.case_id);
  }

  uncertainCases(): EvaluationJournalCase[] {
    return this.document.cases
      .filter(item => item.status === "dispatching" || item.status === "indeterminate")
      .map(item => structuredClone(item));
  }

  beginDispatch(caseId: string, requestId: string): EvaluationJournalCase {
    assertRequestId(requestId);
    const current = this.requireCase(caseId);
    if (current.status !== "pending") throw new Error("EVALUATION_JOURNAL_CASE_NOT_PENDING");
    if (this.document.cases.some(item => item.request_id === requestId)) {
      throw new Error("EVALUATION_JOURNAL_REQUEST_ID_DUPLICATE");
    }
    const reserved = this.document.per_case_reservation_micros;
    if (this.committedAndReservedMicros() + reserved > this.document.budget_limit_micros) {
      throw new Error("EVALUATION_JOURNAL_BUDGET_EXHAUSTED");
    }
    const next = this.replaceCase(caseId, {
      ...current, status: "dispatching", request_id: requestId,
      reserved_cost_micros: reserved
    });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === caseId)!);
  }

  completeCase(input: {
    caseId: string;
    actualCostMicros: number;
    rawAnswerRef: string;
    traceRefs?: readonly string[];
  }): EvaluationJournalCase {
    assertSafeInteger(input.actualCostMicros, "EVALUATION_JOURNAL_COST_INVALID");
    if (!input.rawAnswerRef.trim()) throw new Error("EVALUATION_JOURNAL_RAW_ANSWER_REQUIRED");
    const current = this.requireCase(input.caseId);
    if (current.status !== "dispatching" || current.reserved_cost_micros === null) {
      throw new Error("EVALUATION_JOURNAL_CASE_NOT_DISPATCHING");
    }
    if (input.actualCostMicros > current.reserved_cost_micros) {
      throw new Error("EVALUATION_JOURNAL_COST_EXCEEDS_RESERVATION");
    }
    const next = this.replaceCase(input.caseId, {
      ...current, status: "completed", reserved_cost_micros: null,
      actual_cost_micros: input.actualCostMicros,
      raw_answer_ref: input.rawAnswerRef,
      trace_refs: [...(input.traceRefs ?? [])]
    });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === input.caseId)!);
  }

  /** Release a reservation only when Core definitively rejected the request before acceptance. */
  failConfirmedNotAccepted(caseId: string, errorCode: string): EvaluationJournalCase {
    const current = this.requireCase(caseId);
    if (current.status !== "dispatching" || current.request_id === null ||
        current.reserved_cost_micros === null) {
      throw new Error("EVALUATION_JOURNAL_CASE_NOT_DISPATCHING");
    }
    const next = this.replaceCase(caseId, {
      ...current, status: "failed", reserved_cost_micros: null,
      actual_cost_micros: 0, error_code: errorCode
    });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === caseId)!);
  }

  failBeforeDispatch(caseId: string, errorCode: string): EvaluationJournalCase {
    const current = this.requireCase(caseId);
    if (current.status !== "pending") throw new Error("EVALUATION_JOURNAL_CASE_NOT_PENDING");
    const next = this.replaceCase(caseId, { ...current, status: "failed", error_code: errorCode });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === caseId)!);
  }

  markIndeterminate(caseId: string, errorCode: string): EvaluationJournalCase {
    const current = this.requireCase(caseId);
    if (current.status !== "dispatching") throw new Error("EVALUATION_JOURNAL_CASE_NOT_DISPATCHING");
    const next = this.replaceCase(caseId, { ...current, status: "indeterminate", error_code: errorCode });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === caseId)!);
  }

  /** Apply a completed result only after an authoritative Core request lookup. */
  reconcileCompleted(input: {
    caseId: string;
    actualCostMicros: number;
    rawAnswerRef: string;
    traceRefs?: readonly string[];
  }): EvaluationJournalCase {
    const current = this.requireCase(input.caseId);
    if (!(current.status === "dispatching" || current.status === "indeterminate") || current.reserved_cost_micros === null) {
      throw new Error("EVALUATION_JOURNAL_CASE_NOT_UNCERTAIN");
    }
    return this.completeFromReservation(input, current);
  }

  /** Apply a definite terminal failure reported by Core; the reservation is settled, not refunded blindly. */
  reconcileFailed(input: {
    caseId: string;
    actualCostMicros: number;
    errorCode: string;
  }): EvaluationJournalCase {
    assertSafeInteger(input.actualCostMicros, "EVALUATION_JOURNAL_COST_INVALID");
    const current = this.requireCase(input.caseId);
    if (!(current.status === "dispatching" || current.status === "indeterminate") || current.reserved_cost_micros === null) {
      throw new Error("EVALUATION_JOURNAL_CASE_NOT_UNCERTAIN");
    }
    if (input.actualCostMicros > current.reserved_cost_micros) {
      throw new Error("EVALUATION_JOURNAL_COST_EXCEEDS_RESERVATION");
    }
    const next = this.replaceCase(input.caseId, {
      ...current, status: "failed", reserved_cost_micros: null,
      actual_cost_micros: input.actualCostMicros, error_code: input.errorCode
    });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === input.caseId)!);
  }

  private completeFromReservation(input: {
    caseId: string;
    actualCostMicros: number;
    rawAnswerRef: string;
    traceRefs?: readonly string[];
  }, current: EvaluationJournalCase): EvaluationJournalCase {
    assertSafeInteger(input.actualCostMicros, "EVALUATION_JOURNAL_COST_INVALID");
    if (!input.rawAnswerRef.trim()) throw new Error("EVALUATION_JOURNAL_RAW_ANSWER_REQUIRED");
    if (input.actualCostMicros > current.reserved_cost_micros!) {
      throw new Error("EVALUATION_JOURNAL_COST_EXCEEDS_RESERVATION");
    }
    const next = this.replaceCase(input.caseId, {
      ...current, status: "completed", reserved_cost_micros: null,
      actual_cost_micros: input.actualCostMicros,
      raw_answer_ref: input.rawAnswerRef,
      trace_refs: [...(input.traceRefs ?? [])]
    });
    this.persist(next);
    return structuredClone(next.cases.find(item => item.case_id === input.caseId)!);
  }

  private requireCase(caseId: string): EvaluationJournalCase {
    const item = this.document.cases.find(candidate => candidate.case_id === caseId);
    if (!item) throw new Error("EVALUATION_JOURNAL_CASE_NOT_FOUND");
    return item;
  }

  private replaceCase(caseId: string, replacement: EvaluationJournalCase): EvaluationJournalDocument {
    return {
      ...this.document, updated_at: new Date().toISOString(),
      cases: this.document.cases.map(item => item.case_id === caseId ? replacement : item)
    };
  }

  private committedAndReservedMicros(): number {
    return this.document.cases.reduce((sum, item) =>
      sum + (item.actual_cost_micros ?? item.reserved_cost_micros ?? 0), 0);
  }

  private persist(next: EvaluationJournalDocument, exclusive = false): void {
    const validatedNext = validateDocument(next);
    const lock = this.path + ".lock";
    try { mkdirSync(lock, { mode: 0o700 }); }
    catch { throw new Error("EVALUATION_JOURNAL_LOCKED"); }
    const temporary = this.path + ".tmp-" + randomUUID();
    let fd: number | undefined;
    try {
      const serialized = JSON.stringify(validatedNext, null, 2) + "\n";
      fd = openSync(temporary, "wx", 0o600);
      writeFileSync(fd, serialized, "utf8");
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      if (exclusive && existsSync(this.path)) throw new Error("EVALUATION_JOURNAL_ALREADY_EXISTS");
      if (!exclusive) {
        let diskDocument: unknown;
        try { diskDocument = JSON.parse(readFileSync(this.path, "utf8")) as unknown; }
        catch { throw new Error("EVALUATION_JOURNAL_CONCURRENT_MODIFICATION"); }
        if (JSON.stringify(validateDocument(diskDocument)) !== JSON.stringify(this.document)) {
          throw new Error("EVALUATION_JOURNAL_CONCURRENT_MODIFICATION");
        }
      }
      renameSync(temporary, this.path);
      const dirFd = openSync(dirname(this.path), "r");
      try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
      this.document = validatedNext;
    } catch (error) {
      if (fd !== undefined) closeSync(fd);
      try { rmSync(temporary, { force: true }); } catch { /* best effort cleanup */ }
      if (error instanceof Error && [
        "EVALUATION_JOURNAL_ALREADY_EXISTS",
        "EVALUATION_JOURNAL_CONCURRENT_MODIFICATION"
      ].includes(error.message)) throw error;
      throw new Error("EVALUATION_JOURNAL_PERSIST_FAILED");
    } finally {
      try { rmSync(lock, { recursive: true, force: true }); } catch { /* preserve primary outcome */ }
    }
  }
}
