import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { EvaluationStepExecutionJournal } from "../src/evaluation/step-execution-journal.js";

test("persists one immutable conversation mapping and independent checkpoints under one global budget", t => {
  const root = mkdtempSync(join(tmpdir(), "guifen-step-journal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "steps.json");
  const journal = EvaluationStepExecutionJournal.create({
    path, runId: "multi-turn-run", currency: "USD",
    budgetLimitMicros: 15, perStepReservationMicros: 10,
    cases: [{
      caseId: "memory-case-1",
      conversationId: "00000000-0000-4000-8000-000000000001",
      prompts: ["remember this fact", "recall the fact", "final question"]
    }, {
      caseId: "single-case-1",
      conversationId: "00000000-0000-4000-8000-000000000002",
      prompts: ["single turn"]
    }]
  });

  journal.beginDispatch("memory-case-1-step-0", "request-setup-0");
  assert.throws(() => journal.beginDispatch("memory-case-1-step-1", "request-setup-1"), /BUDGET_EXHAUSTED/);
  const reopened = EvaluationStepExecutionJournal.open(path);
  assert.equal(reopened.caseRecord("memory-case-1").conversation_id,
    "00000000-0000-4000-8000-000000000001");
  assert.equal(reopened.caseRecord("memory-case-1").steps[0]?.status, "dispatching");
  assert.equal(reopened.caseRecord("memory-case-1").steps[1]?.status, "pending");
  assert.equal(reopened.uncertainSteps()[0]?.request_id, "request-setup-0");
});

test("rejects duplicate conversations and malformed multi-turn step plans", t => {
  const root = mkdtempSync(join(tmpdir(), "guifen-step-journal-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "steps.json");
  const create = (cases: Parameters<typeof EvaluationStepExecutionJournal.create>[0]["cases"]) =>
    EvaluationStepExecutionJournal.create({
      path, runId: "multi-turn-run", currency: "USD",
      budgetLimitMicros: 100, perStepReservationMicros: 10, cases
    });
  const base = {
    caseId: "case-1", conversationId: "00000000-0000-4000-8000-000000000001",
    prompts: ["setup", "final"]
  };
  assert.throws(() => create([base, { ...base, caseId: "case-2" }]), /CASE_DUPLICATE_OR_EMPTY/);
  assert.throws(() => create([{ ...base, prompts: [] }]), /PROMPTS_INVALID/);
});

test("does not permit a journal inside the source repository", t => {
  assert.throws(() => EvaluationStepExecutionJournal.create({
    path: resolve(process.cwd(), "step-journal.json"), runId: "multi-turn-run",
    currency: "USD", budgetLimitMicros: 100, perStepReservationMicros: 10,
    cases: [{ caseId: "case-1", conversationId: "00000000-0000-4000-8000-000000000001", prompts: ["final"] }]
  }), /MUST_BE_OUTSIDE_REPOSITORY/);
});


test("recovers a stale multi-turn journal lock without clearing a live owner's lock", t => {
  const root = mkdtempSync(join(tmpdir(), "guifen-step-stale-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "steps.json");
  const journal = EvaluationStepExecutionJournal.create({
    path, runId: "stale-step-lock", currency: "USD",
    budgetLimitMicros: 100, perStepReservationMicros: 10,
    cases: [{ caseId: "case-1", conversationId: "00000000-0000-4000-8000-000000000001", prompts: ["final"] }]
  });
  mkdirSync(path + ".lock");
  writeFileSync(path + ".lock/owner.json", JSON.stringify({ pid: 2_147_483_647, token: "dead-owner" }));
  assert.equal(journal.beginDispatch("case-1-step-0", "request-after-crash").status, "dispatching");
  const liveLock = path + ".lock";
  mkdirSync(liveLock);
  writeFileSync(liveLock + "/owner.json", JSON.stringify({ pid: process.pid, token: "live-owner" }));
  assert.throws(() => EvaluationStepExecutionJournal.open(path).markIndeterminate("case-1-step-0", "test"), /JOURNAL_LOCKED/);
});
