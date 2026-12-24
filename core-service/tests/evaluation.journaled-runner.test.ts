import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { EvaluationExecutionJournal } from "../src/evaluation/execution-journal.js";
import { EvaluationStepExecutionJournal } from "../src/evaluation/step-execution-journal.js";
import { runJournaledEvaluation } from "../src/evaluation/journaled-runner.js";
import { createEvaluationRequestId } from "../src/evaluation/core-adapter.js";
import { createEvaluationRunPlan } from "../src/evaluation/runner.js";

function fixture(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "guifen-journaled-runner-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function planForRun() {
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const dataset = JSON.parse(source);
  // This test exercises the single-turn orchestration path. Multi-turn cases are
  // intentionally tested as a hard stop until per-step journaling is implemented.
  for (const item of dataset.cases) {
    delete item.setup_turns;
    if (item.category === "memory_continuity") item.evaluation_mode = "single_turn";
  }
  const datasetRaw = JSON.stringify(dataset);
  return createEvaluationRunPlan({
    datasetRaw,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "journaled-run-1"
    }
  });
}

function capabilities() {
  return new Response(JSON.stringify({
    backendProtocol: { mode: "request-id", idempotency: true, statusQuery: true },
    statusSemantics: { notFound: "unknown", indeterminate: "unknown" }
  }), { status: 200 });
}

test("refuses datasets with setup turns until every turn has its own journal checkpoint", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const dataset = JSON.parse(source);
  const plan = createEvaluationRunPlan({
    datasetRaw: source,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "journaled-run-2"
    }
  });
  const journal = EvaluationExecutionJournal.create({
    path: join(root, "journal.json"), runId: plan.run_id,
    caseIds: plan.cases.map(item => item.id), currency: "USD",
    budgetLimitMicros: 100_000_000, perCaseReservationMicros: 1_000_000
  });
  await assert.rejects(() => runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: "00000000-0000-4000-8000-000000000001",
      artifactDirectory: join(root, item.id), fetchImpl: fetch
    }),
    settleActualCostMicros: async () => 0
  }), /EVALUATION_SETUP_TURNS_REQUIRE_STEP_JOURNAL/);
  assert.ok(dataset.cases.some((item: { setup_turns?: string[] }) => (item.setup_turns?.length ?? 0) > 0));
});

test("rejects a conversation reused across dataset cases", async t => {
  const root = fixture(t);
  const plan = await planForRun();
  const journal = EvaluationExecutionJournal.create({
    path: join(root, "shared-conversation-journal.json"), runId: plan.run_id,
    caseIds: plan.cases.map(item => item.id), currency: "USD",
    budgetLimitMicros: 100_000_000, perCaseReservationMicros: 1_000_000
  });
  await assert.rejects(() => runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: "00000000-0000-4000-8000-000000000001",
      artifactDirectory: join(root, item.id), fetchImpl: fetch
    }),
    settleActualCostMicros: async () => 0
  }), /EVALUATION_CASE_CONVERSATION_NOT_UNIQUE/);
  assert.ok(journal.pendingCaseIds().length === 100);
});

test("resumes an uncertain case by querying its original request ID without another POST", async t => {
  const root = fixture(t);
  const plan = await planForRun();
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const journal = EvaluationExecutionJournal.create({
    path: join(root, "resume-journal.json"), runId: plan.run_id,
    caseIds: plan.cases.map(item => item.id), currency: "USD",
    budgetLimitMicros: 100_000_000, perCaseReservationMicros: 1_000_000
  });
  const first = plan.cases[0]!;
  const originalRequestId = createEvaluationRequestId(plan.run_id, first.id, first.prompt);
  journal.beginDispatch(first.id, originalRequestId);
  // Simulate a crash immediately after the durable pre-POST dispatch checkpoint.
  // The journal remains "dispatching" because the process died before recording a response.
  let statusQueries = 0;
  let posts = 0;
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => {
      const index = plan.cases.findIndex(candidate => candidate.id === item.id);
      return {
        baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
        deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
        conversationId: "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
        artifactDirectory: join(root, "artifacts", item.id),
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.endsWith("/core/v1/requests/" + originalRequestId)) {
            statusQueries += 1;
            return new Response(JSON.stringify({
              turn: { id: "recovered-turn", requestId: originalRequestId, status: "completed" },
              assistantMessage: { id: "recovered-message", role: "assistant", content: "recovered synthetic answer" }
            }), { status: 200 });
          }
          if (url.endsWith("/core/v1/capabilities")) return capabilities();
          if (url.endsWith("/messages")) {
            posts += 1;
            const body = JSON.parse(String(init?.body));
            return new Response(JSON.stringify({
              turn: { id: "turn-" + posts, requestId: body.requestId, status: "completed" },
              assistantMessage: { id: "message-" + posts, role: "assistant", content: "synthetic answer" }
            }), { status: 200 });
          }
          throw new Error("unexpected synthetic request");
        }
      };
    },
    settleActualCostMicros: async () => 1
  });
  assert.equal(results[0]?.status, "completed");
  assert.equal(results[0]?.requestId, originalRequestId);
  assert.equal(statusQueries, 1);
  assert.equal(posts, 99);
  assert.ok(results.every(item => item.status === "completed"));
});

test("executes each single-turn case in its own conversation and persists every checkpoint", async t => {
  const root = fixture(t);
  const plan = await planForRun();
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const journal = EvaluationExecutionJournal.create({
    path: join(root, "journal.json"), runId: plan.run_id,
    caseIds: plan.cases.map(item => item.id), currency: "USD",
    budgetLimitMicros: 100_000_000, perCaseReservationMicros: 1_000_000
  });
  const conversations = new Set<string>();
  let posts = 0;
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => {
      const index = plan.cases.findIndex(candidate => candidate.id === item.id);
      const conversationId = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversations.add(conversationId);
      return {
        baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
        deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
        conversationId, artifactDirectory: join(root, "artifacts", item.id),
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.endsWith("/core/v1/capabilities")) return capabilities();
          if (url.endsWith("/messages")) {
            posts += 1;
            const body = JSON.parse(String(init?.body));
            return new Response(JSON.stringify({
              turn: { id: "turn-" + posts, requestId: body.requestId, status: "completed" },
              assistantMessage: { id: "message-" + posts, role: "assistant", content: "synthetic answer" }
            }), { status: 200 });
          }
          throw new Error("unexpected synthetic request");
        }
      };
    },
    settleActualCostMicros: async () => 1
  });
  assert.equal(results.length, 100);
  assert.ok(results.every(item => item.status === "completed"));
  assert.equal(posts, 100);
  assert.equal(conversations.size, 100);
  assert.ok(journal.snapshot().cases.every(item => item.status === "completed" && item.actual_cost_micros === 1));
});


test("executes setup and final turns sequentially in one persisted conversation per case", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const plan = createEvaluationRunPlan({
    datasetRaw: source,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "multi-turn-step-run"
    }
  });
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const conversationByCase = new Map<string, string>();
  const journal = EvaluationStepExecutionJournal.create({
    path: join(root, "steps.json"), runId: plan.run_id, currency: "USD",
    budgetLimitMicros: 200_000_000, perStepReservationMicros: 1_000_000,
    cases: plan.cases.map((item, index) => {
      const conversationId = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversationByCase.set(item.id, conversationId);
      return {
        caseId: item.id, conversationId,
        prompts: [...(item.setup_turns ?? []), item.prompt]
      };
    })
  });
  let posts = 0;
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: conversationByCase.get(item.id)!,
      artifactDirectory: join(root, "artifacts", item.id),
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/core/v1/capabilities")) return capabilities();
        if (url.endsWith("/evidence")) return new Response("{}", { status: 404 });
        if (url.endsWith("/messages")) {
          posts += 1;
          const body = JSON.parse(String(init?.body));
          return new Response(JSON.stringify({
            turn: { id: "turn-" + posts, requestId: body.requestId, status: "completed" },
            assistantMessage: { id: "message-" + posts, role: "assistant", content: "synthetic step answer " + posts }
          }), { status: 200 });
        }
        throw new Error("unexpected synthetic request: " + url);
      }
    }),
    settleActualCostMicros: async () => 1
  });
  const expectedSteps = plan.cases.reduce((sum, item) => sum + (item.setup_turns?.length ?? 0) + 1, 0);
  assert.equal(expectedSteps, 130);
  assert.equal(posts, expectedSteps);
  assert.equal(results.length, 100);
  assert.ok(results.every(item => item.status === "completed"));
  assert.ok(journal.snapshot().cases.every(item =>
    item.steps.every(step => step.status === "completed" &&
      step.actual_cost_micros === null && step.reserved_cost_micros === 1_000_000)
  ));
  assert.equal(new Set(journal.snapshot().cases.map(item => item.conversation_id)).size, 100);
});


test("retains the reservation for a terminal Core failure until aggregate billing review", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const plan = createEvaluationRunPlan({
    datasetRaw: source,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "failed-step-run-settlement"
    }
  });
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const conversationByCase = new Map<string, string>();
  const journal = EvaluationStepExecutionJournal.create({
    path: join(root, "failed-step-settlement.json"), runId: plan.run_id, currency: "USD",
    budgetLimitMicros: 200_000_000, perStepReservationMicros: 1_000_000,
    cases: plan.cases.map((item, index) => {
      const conversationId = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversationByCase.set(item.id, conversationId);
      return { caseId: item.id, conversationId, prompts: [...(item.setup_turns ?? []), item.prompt] };
    })
  });
  const affected = plan.cases[0]!;
  const prompt = affected.setup_turns?.[0] ?? affected.prompt;
  const stepId = affected.id + "-step-0";
  const requestId = createEvaluationRequestId(plan.run_id, stepId, prompt);
  journal.beginDispatch(stepId, requestId);
  let statusQueries = 0;
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: conversationByCase.get(item.id)!,
      artifactDirectory: join(root, "artifacts", item.id),
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/core/v1/requests/" + requestId)) {
          statusQueries += 1;
          return new Response(JSON.stringify({
            turn: { id: "failed-turn", requestId, status: "failed" }, assistantMessage: null
          }), { status: 200 });
        }
        if (url.endsWith("/core/v1/capabilities")) return capabilities();
        if (url.endsWith("/messages")) {
          const body = JSON.parse(String(init?.body));
          return new Response(JSON.stringify({
            turn: { id: "turn-" + item.id, requestId: body.requestId, status: "completed" },
            assistantMessage: { id: "message-" + item.id, role: "assistant", content: "synthetic answer" }
          }), { status: 200 });
        }
        if (url.endsWith("/evidence")) return new Response("{}", { status: 404 });
        throw new Error("unexpected synthetic request: " + url);
      }
    })
  });
  assert.equal(statusQueries, 1);
  assert.equal(results[0]?.status, "failed");
  assert.equal(journal.caseRecord(affected.id).steps[0]?.reserved_cost_micros, 1_000_000);
  assert.equal(journal.caseRecord(affected.id).steps[0]?.actual_cost_micros, null);
});

test("rejects a journal request ID that does not match its immutable case step before any network call", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const plan = createEvaluationRunPlan({
    datasetRaw: source,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "tampered-request-id-run"
    }
  });
  const conversationByCase = new Map<string, string>();
  const journal = EvaluationStepExecutionJournal.create({
    path: join(root, "tampered-steps.json"), runId: plan.run_id, currency: "USD",
    budgetLimitMicros: 200_000_000, perStepReservationMicros: 1_000_000,
    cases: plan.cases.map((item, index) => {
      const conversationId = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversationByCase.set(item.id, conversationId);
      return { caseId: item.id, conversationId, prompts: [...(item.setup_turns ?? []), item.prompt] };
    })
  });
  const firstCase = plan.cases.find(item => (item.setup_turns?.length ?? 0) > 0)!;
  journal.beginDispatch(firstCase.id + "-step-0", "tampered-request-id");
  let networkCalls = 0;
  await assert.rejects(() => runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: conversationByCase.get(item.id)!,
      artifactDirectory: join(root, "tampered-artifacts", item.id),
      fetchImpl: async () => {
        networkCalls += 1;
        throw new Error("network must not be reached");
      }
    }),
    settleActualCostMicros: async () => 1
  }), /EVALUATION_STEP_JOURNAL_REQUEST_ID_MISMATCH/);
  assert.equal(networkCalls, 0);
  assert.equal(journal.caseRecord(firstCase.id).steps[0]?.status, "dispatching");
});

test("recovers a dispatched setup step by its original request ID before continuing the same conversation", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const plan = createEvaluationRunPlan({
    datasetRaw: source,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "multi-turn-recovery-run"
    }
  });
  const firstCase = plan.cases.find(item => (item.setup_turns?.length ?? 0) > 0)!;
  const firstPrompt = firstCase.setup_turns![0]!;
  const firstCaseIndex = plan.cases.findIndex(item => item.id === firstCase.id);
  const conversationId = "00000000-0000-4000-8000-" + String(firstCaseIndex + 1).padStart(12, "0");
  mkdirSync(join(root, "recovery-artifacts"), { recursive: true });
  const conversationByCase = new Map<string, string>();
  const journal = EvaluationStepExecutionJournal.create({
    path: join(root, "recovery-steps.json"), runId: plan.run_id, currency: "USD",
    budgetLimitMicros: 200_000_000, perStepReservationMicros: 1_000_000,
    cases: plan.cases.map((item, index) => {
      const id = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversationByCase.set(item.id, id);
      return { caseId: item.id, conversationId: id, prompts: [...(item.setup_turns ?? []), item.prompt] };
    })
  });
  const recoveredRequestId = createEvaluationRequestId(plan.run_id, firstCase.id + "-step-0", firstPrompt);
  journal.beginDispatch(firstCase.id + "-step-0", recoveredRequestId);
  let statusQueries = 0;
  let posts = 0;
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: conversationByCase.get(item.id)!,
      artifactDirectory: join(root, "recovery-artifacts", item.id),
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/core/v1/capabilities")) return capabilities();
        if (url.endsWith("/evidence")) return new Response("{}", { status: 404 });
        if (url.endsWith("/core/v1/requests/" + recoveredRequestId)) {
          statusQueries += 1;
          return new Response(JSON.stringify({
            turn: { id: "recovered-turn", requestId: recoveredRequestId, status: "completed" },
            assistantMessage: { id: "recovered-message", role: "assistant", content: "recovered setup context" }
          }), { status: 200 });
        }
        if (url.endsWith("/messages")) {
          posts += 1;
          const body = JSON.parse(String(init?.body));
          return new Response(JSON.stringify({
            turn: { id: "turn-" + posts, requestId: body.requestId, status: "completed" },
            assistantMessage: { id: "message-" + posts, role: "assistant", content: "continued synthetic context" }
          }), { status: 200 });
        }
        throw new Error("unexpected synthetic request: " + url);
      }
    }),
    settleActualCostMicros: async () => 1
  });
  const expectedSteps = plan.cases.reduce((sum, item) => sum + (item.setup_turns?.length ?? 0) + 1, 0);
  assert.equal(statusQueries, 1);
  assert.equal(posts, expectedSteps - 1);
  assert.ok(results.every(item => item.status === "completed"));
  assert.ok(journal.caseRecord(firstCase.id).steps.every(step => step.status === "completed"));
  assert.equal(journal.caseRecord(firstCase.id).conversation_id, conversationId);
});



test("terminalizes later steps after a setup failure and permits aggregate settlement after a budget stop", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const dataset = JSON.parse(source);
  dataset.cases[0].setup_turns = ["Remember this temporary test fact."];
  dataset.cases[0].evaluation_mode = "scripted_multi_turn";
  const plan = createEvaluationRunPlan({
    datasetRaw: JSON.stringify(dataset),
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "terminalize-failed-steps"
    }
  });
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const conversations = new Map<string, string>();
  const journal = EvaluationStepExecutionJournal.create({
    path: join(root, "terminalize-steps.json"), runId: plan.run_id, currency: "USD",
    budgetLimitMicros: 1, perStepReservationMicros: 1,
    cases: plan.cases.map((item, index) => {
      const conversationId = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversations.set(item.id, conversationId);
      return { caseId: item.id, conversationId, prompts: [...(item.setup_turns ?? []), item.prompt] };
    })
  });
  let posts = 0;
  const results = await runJournaledEvaluation(plan, {
    journal,
    adapterConfigForCase: item => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: conversations.get(item.id)!,
      artifactDirectory: join(root, "artifacts", item.id),
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/core/v1/capabilities")) return capabilities();
        if (url.endsWith("/messages")) {
          posts += 1;
          const requestId = JSON.parse(String(init?.body)).requestId;
          return new Response(JSON.stringify({
            turn: { id: "failed-setup-turn", requestId, status: "processing" },
            assistantMessage: null
          }), { status: 202 });
        }
        if (url.includes("/core/v1/requests/")) {
          const requestId = url.slice(url.lastIndexOf("/") + 1);
          return new Response(JSON.stringify({
            turn: { id: "failed-setup-turn", requestId, status: "failed" },
            assistantMessage: null
          }), { status: 200 });
        }
        throw new Error("unexpected synthetic request: " + url);
      }
    })
  });

  const failedCase = journal.caseRecord(plan.cases[0]!.id);
  assert.equal(posts, 1);
  assert.equal(results[0]?.status, "failed");
  assert.equal(failedCase.steps[0]?.status, "failed");
  assert.equal(failedCase.steps[1]?.status, "failed");
  assert.equal(failedCase.steps[1]?.error_code, "EVALUATION_PREVIOUS_STEP_FAILED");
  assert.ok(journal.snapshot().cases.every(item => item.steps.every(step => step.status === "failed")));
  assert.doesNotThrow(() => journal.settleRun({
    actualCostMicros: 0,
    evidenceSha256: "a".repeat(64),
    evidenceRef: join(root, "billing-evidence.json"),
    reviewedBy: "test-reviewer",
    reviewedAt: "2026-12-24T00:00:00.000Z"
  }));
});


test("limits new multi-turn step dispatches and resumes the same journal without replay", async t => {
  const root = fixture(t);
  const source = await readFile(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const plan = createEvaluationRunPlan({
    datasetRaw: source,
    metadata: {
      coreCommitSha: "a".repeat(40), deploymentState: "isolated-test",
      provider: "synthetic", modelId: "fake-only", promptPolicyVersion: "test-v1",
      toolsMocked: true, runId: "bounded-multi-turn-run"
    }
  });
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const conversationByCase = new Map<string, string>();
  const journal = EvaluationStepExecutionJournal.create({
    path: join(root, "bounded-steps.json"), runId: plan.run_id, currency: "USD",
    budgetLimitMicros: 200_000_000, perStepReservationMicros: 1_000_000,
    cases: plan.cases.map((item, index) => {
      const conversationId = "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
      conversationByCase.set(item.id, conversationId);
      return { caseId: item.id, conversationId, prompts: [...(item.setup_turns ?? []), item.prompt] };
    })
  });
  let posts = 0;
  const options = {
    journal,
    adapterConfigForCase: (item: typeof plan.cases[number]) => ({
      baseUrl: "http://guifen-core-eval:8788", allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43), allowedOrigin: "http://evaluation.test",
      conversationId: conversationByCase.get(item.id)!,
      artifactDirectory: join(root, "artifacts", item.id),
      fetchImpl: async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/core/v1/capabilities")) return capabilities();
        if (url.endsWith("/evidence")) return new Response("{}", { status: 404 });
        if (url.endsWith("/messages")) {
          posts += 1;
          const body = JSON.parse(String(init?.body));
          return new Response(JSON.stringify({
            turn: { id: "turn-" + posts, requestId: body.requestId, status: "completed" },
            assistantMessage: { id: "message-" + posts, role: "assistant", content: "synthetic bounded answer " + posts }
          }), { status: 200 });
        }
        throw new Error("unexpected synthetic request: " + url);
      }
    })
  };
  const first = await runJournaledEvaluation(plan, { ...options, maxSteps: 1 });
  assert.equal(posts, 1);
  assert.equal(journal.snapshot().cases.flatMap(item => item.steps).filter(step => step.status === "completed").length, 1);
  assert.equal(journal.snapshot().cases.flatMap(item => item.steps).filter(step => step.status === "pending").length, 129);
  assert.ok(first.every(item => item.status === "completed" || item.status === "pending"));
  assert.equal(first.filter(item => item.status === "completed").length + first.filter(item => item.status === "pending").length, 100);
  const resumed = await runJournaledEvaluation(plan, options);
  assert.equal(posts, 130);
  assert.ok(resumed.every(item => item.status === "completed"));
  assert.ok(journal.snapshot().cases.every(item => item.steps.every(step => step.status === "completed")));
});
