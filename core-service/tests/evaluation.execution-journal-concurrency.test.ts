import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EvaluationExecutionJournal } from "../src/evaluation/execution-journal.js";

test("rejects stale concurrent journal writers instead of losing a committed checkpoint", t => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-eval-lock-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "run.json");
  const first = EvaluationExecutionJournal.create({
    path, runId: "lock-test", caseIds: ["case-1", "case-2"],
    currency: "USD", budgetLimitMicros: 10_000_000,
    perCaseReservationMicros: 5_000_000
  });
  const stale = EvaluationExecutionJournal.open(path);

  first.beginDispatch("case-1", "request-1");
  assert.throws(() => stale.beginDispatch("case-2", "request-2"), /CONCURRENT_MODIFICATION/);
  const latest = EvaluationExecutionJournal.open(path);
  assert.deepEqual(latest.pendingCaseIds(), ["case-2"]);
  assert.equal(latest.uncertainCases()[0]?.request_id, "request-1");
});
