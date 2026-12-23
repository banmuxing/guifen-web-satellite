import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { EvaluationExecutionJournal } from "../src/evaluation/execution-journal.js";

function fixture(t: { after(callback: () => void): void }, name = "journal") {
  const directory = mkdtempSync(join(tmpdir(), "guifen-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, name + ".json");
}

function create(path: string, budget = 10_000_000, reservation = 6_000_000) {
  return EvaluationExecutionJournal.create({
    path, runId: "test-run", caseIds: ["case-1", "case-2"],
    currency: "CNY", budgetLimitMicros: budget,
    perCaseReservationMicros: reservation
  });
}

test("writes dispatch intent before execution and never returns uncertain work to pending", t => {
  const path = fixture(t);
  const journal = create(path);
  journal.beginDispatch("case-1", "request-1");

  const recovered = EvaluationExecutionJournal.open(path);
  assert.deepEqual(recovered.pendingCaseIds(), ["case-2"]);
  assert.equal(recovered.uncertainCases()[0]?.status, "dispatching");
  assert.throws(() => recovered.beginDispatch("case-1", "request-1"), /CASE_NOT_PENDING/);
  assert.throws(() => recovered.beginDispatch("case-2", "request-1"), /REQUEST_ID_DUPLICATE/);
});

test("reserves the maximum per-case cost before dispatch and trips the budget fuse", t => {
  const path = fixture(t);
  const journal = create(path, 10_000_000, 6_000_000);
  journal.beginDispatch("case-1", "request-1");
  assert.throws(() => journal.beginDispatch("case-2", "request-2"), /BUDGET_EXHAUSTED/);

  journal.completeCase({
    caseId: "case-1", actualCostMicros: 4_000_000,
    rawAnswerRef: "private-eval://answer/1"
  });
  journal.beginDispatch("case-2", "request-2");
  assert.equal(journal.snapshot().cases[1]?.reserved_cost_micros, 6_000_000);
});

test("indeterminate requests retain their reservation until authoritative reconciliation", t => {
  const path = fixture(t);
  const journal = create(path, 12_000_000, 6_000_000);
  // Simulate process death immediately after beginDispatch() fsyncs the request ID.
  journal.beginDispatch("case-1", "request-1");

  const recovered = EvaluationExecutionJournal.open(path);
  assert.deepEqual(recovered.pendingCaseIds(), ["case-2"]);
  assert.equal(recovered.uncertainCases()[0]?.status, "indeterminate");
  assert.throws(() => recovered.reconcileCompleted({
    caseId: "case-1", actualCostMicros: 6_000_001,
    rawAnswerRef: "private://answer"
  }), /COST_EXCEEDS_RESERVATION/);

  recovered.reconcileCompleted({
    caseId: "case-1", actualCostMicros: 2_000_000,
    rawAnswerRef: "private-eval://answer/1",
    traceRefs: ["private-eval://trace/1"]
  });
  assert.equal(recovered.snapshot().cases[0]?.status, "completed");
  assert.equal(recovered.snapshot().cases[0]?.reserved_cost_micros, null);
  assert.equal(recovered.snapshot().cases[0]?.actual_cost_micros, 2_000_000);
});

test("reconciles a definite Core failure without blindly releasing the reservation", t => {
  const path = fixture(t);
  const journal = create(path, 12_000_000, 6_000_000);
  // A process may die before it can transition dispatching -> indeterminate.
  journal.beginDispatch("case-1", "request-1");
  journal.reconcileFailed({
    caseId: "case-1", actualCostMicros: 500_000,
    errorCode: "CORE_REQUEST_FAILED"
  });
  assert.equal(journal.snapshot().cases[0]?.status, "failed");
  assert.equal(journal.snapshot().cases[0]?.actual_cost_micros, 500_000);
});

test("does not allow an execution journal inside the source repository", t => {
  assert.throws(() => create(resolve(process.cwd(), "evaluation-journal.json")), /MUST_BE_OUTSIDE_REPOSITORY/);
});

test("rejects failed journal entries that omit settlement after dispatch", t => {
  const path = fixture(t, "failed-without-settlement");
  const journal = create(path, 12_000_000, 6_000_000);
  journal.beginDispatch("case-1", "request-1");
  const document = JSON.parse(readFileSync(path, "utf8")) as {
    cases: Array<Record<string, unknown>>
  };
  document.cases[0] = {
    ...document.cases[0],
    status: "failed",
    reserved_cost_micros: null,
    actual_cost_micros: null,
    error_code: "CORE_REQUEST_FAILED"
  };
  writeFileSync(path, JSON.stringify(document), "utf8");
  assert.throws(
    () => EvaluationExecutionJournal.open(path),
    /EVALUATION_JOURNAL_FAILED_CASE_INVALID/
  );
});

test("rejects invalid reservation sizes and duplicate case identifiers", t => {
  const path = fixture(t);
  assert.throws(() => EvaluationExecutionJournal.create({
    path, runId: "test-run", caseIds: ["case-1", "case-1"],
    currency: "CNY", budgetLimitMicros: 10, perCaseReservationMicros: 5
  }), /CASE_SET_INVALID/);
  assert.throws(() => EvaluationExecutionJournal.create({
    path, runId: "test-run", caseIds: ["case-1"],
    currency: "CNY", budgetLimitMicros: 10, perCaseReservationMicros: 11
  }), /RESERVATION_INVALID/);
});

test("rejects invalid result evidence before replacing the last durable checkpoint", t => {
  const path = fixture(t, "invalid-evidence");
  const journal = create(path, 12_000_000, 6_000_000);
  journal.beginDispatch("case-1", "request-1");
  const before = journal.snapshot();
  assert.throws(() => journal.completeCase({
    caseId: "case-1", actualCostMicros: 1,
    rawAnswerRef: "private://answer",
    traceRefs: [""]
  }), /TRACE_INVALID/);
  const after = EvaluationExecutionJournal.open(path).snapshot();
  assert.deepEqual(after, before);
});

test("records a pre-dispatch failure without consuming the reserved budget", t => {
  const path = fixture(t, "pre-dispatch-failure");
  const journal = create(path, 12_000_000, 6_000_000);
  journal.failBeforeDispatch("case-1", "ISOLATED_CORE_PREFLIGHT_FAILED");
  const recovered = EvaluationExecutionJournal.open(path);
  assert.equal(recovered.snapshot().cases[0]?.status, "failed");
  assert.equal(recovered.snapshot().cases[0]?.request_id, null);
  assert.equal(recovered.snapshot().cases[0]?.reserved_cost_micros, null);
  assert.deepEqual(recovered.pendingCaseIds(), ["case-2"]);
  recovered.beginDispatch("case-2", "request-2");
  assert.equal(recovered.uncertainCases()[0]?.request_id, "request-2");
});

test("releases a reservation only for an explicit confirmed pre-acceptance rejection", t => {
  const path = fixture(t, "confirmed-rejection");
  const journal = create(path, 12_000_000, 6_000_000);
  journal.beginDispatch("case-1", "request-1");
  journal.failConfirmedNotAccepted("case-1", "CORE_RATE_LIMIT_REJECTED");
  const recovered = EvaluationExecutionJournal.open(path);
  assert.equal(recovered.snapshot().cases[0]?.status, "failed");
  assert.equal(recovered.snapshot().cases[0]?.actual_cost_micros, 0);
  assert.equal(recovered.snapshot().cases[0]?.reserved_cost_micros, null);
  assert.deepEqual(recovered.pendingCaseIds(), ["case-2"]);
});
