import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { MemorySourceResolver } from "../src/memory/memory.source-resolver.js";
import { TaskPlanRepository } from "../src/planning/task-plan.repository.js";

const directories: string[] = [];
function setup() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-task-plan-"));
  directories.push(directory);
  const database = openDatabase(join(directory, "core.sqlite"));
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  dialogue.provisionPrincipal("principal-b");
  const conversation = dialogue.createConversation("principal-a");
  const accepted = dialogue.acceptUserMessage("principal-a", conversation.id, "plan-source-1", "帮我制定一个项目计划");
  return { database, dialogue, conversation, turn: accepted.turn, repository: new TaskPlanRepository(database) };
}
function steps() {
  return [
    { stepNo: 1, title: "核对现状", description: "读取现有配置和文档", dependencies: [], verificationCriteria: ["现状清单已形成"], requiredCapability: "reasoning" as const, riskLevel: "read_only" as const },
    { stepNo: 2, title: "验证方案", description: "根据现状验证实施方案", dependencies: [1], verificationCriteria: ["验证记录可追溯"], requiredCapability: "public_read" as const, riskLevel: "read_only" as const, toolIntent: { toolId: "read_public_page", arguments: { url: "https://example.com" } } }
  ];
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("durable task planning repository", () => {
  it("persists a proposed plan, enforces dependency order, checkpoints each transition, and completes only after explicit verification", () => {
    const state = setup();
    const plan = state.repository.createProposedPlan({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, goal: "完成项目方案", steps: steps(),
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    });
    assert.equal(plan.status, "proposed");
    assert.equal(plan.steps[0]?.status, "pending");
    assert.equal(plan.steps[1]?.status, "pending");

    const accepted = state.repository.acceptPlan(
      "principal-a", plan.id, plan.planSha256, "ACCEPT PLAN " + plan.id, "lan-admin"
    );
    assert.equal(accepted.status, "active");
    assert.equal(accepted.steps[0]?.status, "ready");
    assert.equal(accepted.steps[1]?.status, "pending");

    const started = state.repository.startStep("principal-a", plan.id, accepted.steps[0]!.id, "lan-admin");
    assert.equal(started.steps[0]?.status, "in_progress");
    const observed = state.repository.recordStepObservation({
      principalId: "principal-a", planId: plan.id, stepId: accepted.steps[0]!.id,
      actorId: "lan-admin", resultSummary: "现状核对完成", evidenceRefs: ["dialogue_turn:" + state.turn.id]
    });
    assert.equal(observed.steps[0]?.status, "awaiting_verification");
    assert.throws(() => state.repository.verifyStep({
      principalId: "principal-a", planId: plan.id, stepId: accepted.steps[0]!.id,
      actorId: "lan-admin", outcome: "passed", confirmation: "yes"
    }), /TASK_PLAN_VERIFICATION_CONFIRMATION_REQUIRED/);

    const verified = state.repository.verifyStep({
      principalId: "principal-a", planId: plan.id, stepId: accepted.steps[0]!.id,
      actorId: "lan-admin", outcome: "passed",
      confirmation: "VERIFY STEP " + accepted.steps[0]!.id + " AS PASSED"
    });
    assert.equal(verified.steps[0]?.status, "completed");
    assert.equal(verified.steps[0]?.verificationStatus, "human_confirmed");
    assert.equal(verified.steps[1]?.status, "ready");
    assert.equal((state.database.prepare(
      "SELECT COUNT(*) AS count FROM growth_events WHERE principal_id = ? AND origin = 'automatic'"
    ).get("principal-a") as { count: number }).count, 0);

    const next = state.repository.startStep("principal-a", plan.id, accepted.steps[1]!.id, "lan-admin");
    assert.equal(next.steps[1]?.status, "in_progress");
    state.repository.recordStepObservation({
      principalId: "principal-a", planId: plan.id, stepId: accepted.steps[1]!.id,
      actorId: "lan-admin", resultSummary: "方案验证完成", evidenceRefs: ["dialogue_turn:" + state.turn.id]
    });
    const completed = state.repository.verifyStep({
      principalId: "principal-a", planId: plan.id, stepId: accepted.steps[1]!.id,
      actorId: "lan-admin", outcome: "passed",
      confirmation: "VERIFY STEP " + accepted.steps[1]!.id + " AS PASSED"
    });
    assert.equal(completed.status, "completed");
    const growth = state.database.prepare(`
      SELECT event_type, evidence_kind, evidence_ref, verification_status,
             verified_by, actor_type, actor_id, summary, details_json, occurred_at
      FROM growth_events WHERE principal_id = ? AND origin = 'automatic'
    `).get("principal-a") as {
      event_type: string; evidence_kind: string; evidence_ref: string;
      verification_status: string; verified_by: string; actor_type: string;
      actor_id: string; summary: string; details_json: string; occurred_at: string;
    };
    assert.equal(growth.event_type, "activity_completed");
    assert.equal(growth.evidence_kind, "user_confirmation");
    assert.equal(growth.evidence_ref, "task_plan:" + plan.id);
    assert.equal(growth.verification_status, "user_confirmed");
    assert.equal(growth.verified_by, "lan-admin");
    assert.equal(growth.actor_type, "user");
    assert.equal(growth.actor_id, "lan-admin");
    assert.match(growth.summary, /2 个步骤均有用户确认/);
    const details = JSON.parse(growth.details_json) as Record<string, unknown>;
    assert.equal(details.planId, plan.id);
    assert.equal(details.planSha256, plan.planSha256);
    assert.equal(details.totalSteps, 2);
    assert.equal(details.userVerifiedSteps, 2);
    assert.equal(JSON.stringify(details).includes("完成项目方案"), false);
    assert.equal(JSON.stringify(details).includes("现状核对完成"), false);
    assert.equal(JSON.stringify(details).includes("方案验证完成"), false);
    const resolver = new MemorySourceResolver(state.database);
    assert.equal(resolver.resolve("principal-a", {
      sourceKind: "agent_experience",
      sourceType: "core_event",
      sourceRef: growth.evidence_ref === "task_plan:" + plan.id
        ? (state.database.prepare("SELECT id FROM growth_events WHERE evidence_ref = ?").get(growth.evidence_ref) as { id: string }).id
        : "missing-event",
      sourceCapturedAt: growth.occurred_at,
      extractionMethod: "growth-event"
    }), "verified");
    assert.equal(state.repository.listEvents("principal-a", plan.id).length, 9);
    assert.equal(state.repository.getPlan("principal-b", plan.id), null);
    state.database.close();
  });

  it("rejects evidence from another conversation even when the principal matches", () => {
    const state = setup();
    const plan = state.repository.createProposedPlan({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, goal: "证据范围验证", steps: steps(),
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    });
    const accepted = state.repository.acceptPlan("principal-a", plan.id, plan.planSha256,
      "ACCEPT PLAN " + plan.id, "lan-admin");
    state.repository.startStep("principal-a", plan.id, accepted.steps[0]!.id, "lan-admin");
    const otherConversation = state.dialogue.createConversation("principal-a");
    const otherTurn = state.dialogue.acceptUserMessage("principal-a", otherConversation.id,
      "other-conversation-turn", "另一段对话中的内容").turn;
    assert.throws(() => state.repository.recordStepObservation({
      principalId: "principal-a", planId: plan.id, stepId: accepted.steps[0]!.id,
      actorId: "lan-admin", resultSummary: "不应接受跨对话证据",
      evidenceRefs: ["dialogue_turn:" + otherTurn.id]
    }), /TASK_PLAN_EVIDENCE_NOT_FOUND_OR_OUT_OF_SCOPE/);
    state.database.close();
  });

  it("does not allow a plan to be attached to another principal's turn", () => {
    const state = setup();
    assert.throws(() => state.repository.createProposedPlan({
      principalId: "principal-b", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, goal: "跨主体计划", steps: steps(),
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    }));
    state.database.close();
  });

  it("detects checkpoint corruption instead of restoring untrusted plan state", () => {
    const state = setup();
    const plan = state.repository.createProposedPlan({
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, goal: "校验检查点", steps: steps(),
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    });
    state.database.prepare("UPDATE task_plan_steps SET title = 'tampered' WHERE plan_id = ? AND step_no = 1").run(plan.id);
    assert.throws(() => state.repository.getPlan("principal-a", plan.id), /TASK_PLAN_CHECKPOINT_INTEGRITY_ERROR/);
    state.database.close();
  });

  it("is idempotent for the same principal and source turn", () => {
    const state = setup();
    const input = {
      principalId: "principal-a", conversationId: state.conversation.id,
      sourceTurnId: state.turn.id, goal: "幂等计划", steps: steps(),
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    };
    const first = state.repository.createProposedPlan(input);
    const second = state.repository.createProposedPlan(input);
    assert.equal(second.id, first.id);
    state.database.close();
  });
});
