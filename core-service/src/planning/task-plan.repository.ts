import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import { recordAutomaticGrowthExperience } from "../growth/growth-event.repository.js";

export type TaskPlanStatus = "proposed" | "active" | "blocked" | "completed" | "cancelled";
export type TaskStepStatus = "pending" | "ready" | "in_progress" | "awaiting_verification" | "blocked" | "completed" | "failed" | "skipped";
export type TaskStepVerification = "not_started" | "pending" | "passed" | "failed" | "human_confirmed";

export interface ProposedTaskStep {
  readonly stepNo: number;
  readonly title: string;
  readonly description: string;
  readonly dependencies: readonly number[];
  readonly verificationCriteria: readonly string[];
  readonly requiredCapability: "reasoning" | "public_read" | "user_action";
  readonly riskLevel: "read_only" | "user_confirmation" | "high_risk";
  readonly toolIntent?: { readonly toolId: string; readonly arguments: Readonly<Record<string, unknown>> };
}

export interface TaskPlanStepRecord extends ProposedTaskStep {
  readonly id: string;
  readonly planId: string;
  readonly principalId: string;
  readonly status: TaskStepStatus;
  readonly verificationStatus: TaskStepVerification;
  readonly resultSummary: string | null;
  readonly evidenceRefs: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TaskPlanRecord {
  readonly id: string;
  readonly principalId: string;
  readonly conversationId: string;
  readonly sourceTurnId: string;
  readonly goal: string;
  readonly planSha256: string;
  readonly plannerPolicyVersion: number;
  readonly providerId: string | null;
  readonly modelId: string | null;
  readonly status: TaskPlanStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly acceptedAt: string | null;
  readonly completedAt: string | null;
  readonly steps: readonly TaskPlanStepRecord[];
}

interface PlanRow {
  id: string; principal_id: string; conversation_id: string; source_turn_id: string;
  goal: string; plan_sha256: string; planner_policy_version: number;
  provider_id: string | null; model_id: string | null; status: TaskPlanStatus;
  created_at: string; updated_at: string; accepted_at: string | null; completed_at: string | null;
}
interface StepRow {
  id: string; plan_id: string; principal_id: string; step_no: number;
  title: string; description: string; dependencies_json: string;
  verification_criteria_json: string; required_capability: ProposedTaskStep["requiredCapability"];
  risk_level: ProposedTaskStep["riskLevel"]; tool_intent_json: string | null; status: TaskStepStatus;
  verification_status: TaskStepVerification; result_summary: string | null;
  evidence_refs_json: string; created_at: string; updated_at: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function mapStep(row: StepRow): TaskPlanStepRecord {
  return {
    id: row.id, planId: row.plan_id, principalId: row.principal_id, stepNo: row.step_no,
    title: row.title, description: row.description,
    dependencies: JSON.parse(row.dependencies_json) as number[],
    verificationCriteria: JSON.parse(row.verification_criteria_json) as string[],
    requiredCapability: row.required_capability, riskLevel: row.risk_level,
    ...(row.tool_intent_json ? { toolIntent: JSON.parse(row.tool_intent_json) as ProposedTaskStep["toolIntent"] } : {}),
    status: row.status, verificationStatus: row.verification_status,
    resultSummary: row.result_summary,
    evidenceRefs: JSON.parse(row.evidence_refs_json) as string[],
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}
function mapPlan(row: PlanRow, steps: readonly TaskPlanStepRecord[]): TaskPlanRecord {
  return {
    id: row.id, principalId: row.principal_id, conversationId: row.conversation_id,
    sourceTurnId: row.source_turn_id, goal: row.goal, planSha256: row.plan_sha256,
    plannerPolicyVersion: row.planner_policy_version, providerId: row.provider_id,
    modelId: row.model_id, status: row.status, createdAt: row.created_at,
    updatedAt: row.updated_at, acceptedAt: row.accepted_at, completedAt: row.completed_at,
    steps
  };
}

export class TaskPlanRepository {
  constructor(private readonly database: CoreDatabase) {}

  private readRows(planId: string, principalId: string): { plan: PlanRow; steps: StepRow[] } | null {
    const plan = this.database.prepare(
      "SELECT * FROM task_plans WHERE id = ? AND principal_id = ?"
    ).get(planId, principalId) as PlanRow | undefined;
    if (!plan) return null;
    const steps = this.database.prepare(
      "SELECT * FROM task_plan_steps WHERE plan_id = ? AND principal_id = ? ORDER BY step_no"
    ).all(planId, principalId) as StepRow[];
    return { plan, steps };
  }

  private checkpointState(planId: string, principalId: string): string {
    const rows = this.readRows(planId, principalId);
    if (!rows) throw new Error("TASK_PLAN_NOT_FOUND");
    return JSON.stringify({
      plan: {
        id: rows.plan.id, principalId: rows.plan.principal_id,
        conversationId: rows.plan.conversation_id, sourceTurnId: rows.plan.source_turn_id,
        goal: rows.plan.goal, planSha256: rows.plan.plan_sha256,
        plannerPolicyVersion: rows.plan.planner_policy_version,
        providerId: rows.plan.provider_id, modelId: rows.plan.model_id,
        status: rows.plan.status, createdAt: rows.plan.created_at,
        updatedAt: rows.plan.updated_at, acceptedAt: rows.plan.accepted_at,
        completedAt: rows.plan.completed_at
      },
      steps: rows.steps.map(row => ({
        id: row.id, stepNo: row.step_no, title: row.title, description: row.description,
        dependencies: JSON.parse(row.dependencies_json),
        verificationCriteria: JSON.parse(row.verification_criteria_json),
        requiredCapability: row.required_capability, riskLevel: row.risk_level,
        toolIntent: row.tool_intent_json ? JSON.parse(row.tool_intent_json) : null,
        status: row.status, verificationStatus: row.verification_status,
        resultSummary: row.result_summary, evidenceRefs: JSON.parse(row.evidence_refs_json),
        createdAt: row.created_at, updatedAt: row.updated_at
      }))
    });
  }

  private writeCheckpoint(planId: string, principalId: string, now: string): void {
    const revision = this.database.prepare(
      "SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM task_plan_checkpoints WHERE plan_id = ?"
    ).get(planId) as { revision: number };
    const stateJson = this.checkpointState(planId, principalId);
    this.database.prepare(`
      INSERT INTO task_plan_checkpoints
        (id, plan_id, principal_id, revision, state_json, state_sha256, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), planId, principalId, revision.revision, stateJson, sha256(stateJson), now);
  }

  private appendEvent(input: {
    planId: string; principalId: string; stepId?: string | null;
    eventType: string; actorType: "user" | "agent" | "system";
    actorId?: string | null; payload?: unknown; now: string;
  }): void {
    this.database.prepare(`
      INSERT INTO task_plan_events
        (id, plan_id, principal_id, step_id, event_type, actor_type, actor_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), input.planId, input.principalId, input.stepId ?? null,
      input.eventType, input.actorType, input.actorId ?? null,
      JSON.stringify(input.payload ?? {}), input.now);
  }

  private mapChecked(planId: string, principalId: string): TaskPlanRecord | null {
    const rows = this.readRows(planId, principalId);
    if (!rows) return null;
    const checkpoint = this.database.prepare(`
      SELECT state_json, state_sha256 FROM task_plan_checkpoints
      WHERE plan_id = ? AND principal_id = ? ORDER BY revision DESC LIMIT 1
    `).get(planId, principalId) as { state_json: string; state_sha256: string } | undefined;
    if (!checkpoint || sha256(checkpoint.state_json) !== checkpoint.state_sha256 ||
        checkpoint.state_json !== this.checkpointState(planId, principalId)) {
      throw new Error("TASK_PLAN_CHECKPOINT_INTEGRITY_ERROR");
    }
    return mapPlan(rows.plan, rows.steps.map(mapStep));
  }

  createProposedPlan(input: {
    principalId: string; conversationId: string; sourceTurnId: string; goal: string;
    steps: readonly ProposedTaskStep[]; plannerPolicyVersion: number;
    providerId: string; modelId: string;
  }): TaskPlanRecord {
    if (!input.goal.trim() || input.goal.length > 2000 || input.steps.length < 2 || input.steps.length > 12 ||
        !Number.isInteger(input.plannerPolicyVersion) || input.plannerPolicyVersion < 1 ||
        input.steps.some((step, index) => step.stepNo !== index + 1 ||
          step.dependencies.length > index ||
          step.dependencies.some(dep => !Number.isInteger(dep) || dep < 1 || dep >= step.stepNo) ||
          new Set(step.dependencies).size !== step.dependencies.length ||
          !step.verificationCriteria.length || step.verificationCriteria.length > 5 ||
          (step.requiredCapability === "user_action" && step.riskLevel === "read_only") ||
          (step.requiredCapability === "public_read" && (step.riskLevel !== "read_only" || !step.toolIntent ||
            !["web_search", "read_public_page", "read_github_releases"].includes(step.toolIntent.toolId) ||
            typeof step.toolIntent.arguments !== "object" || step.toolIntent.arguments === null)) ||
          (step.requiredCapability !== "public_read" && step.toolIntent !== undefined))) {
      throw new Error("TASK_PLAN_INPUT_INVALID");
    }
    const existing = this.database.prepare(
      "SELECT id FROM task_plans WHERE principal_id = ? AND source_turn_id = ?"
    ).get(input.principalId, input.sourceTurnId) as { id: string } | undefined;
    if (existing) {
      const plan = this.getPlan(input.principalId, existing.id);
      if (!plan) throw new Error("TASK_PLAN_NOT_FOUND");
      return plan;
    }
    const now = new Date().toISOString();
    const planId = randomUUID();
    const canonical = JSON.stringify({ goal: input.goal, steps: input.steps });
    const save = this.database.transaction(() => {
      this.database.prepare(`
        INSERT INTO task_plans (
          id, principal_id, conversation_id, source_turn_id, goal, plan_sha256,
          planner_policy_version, provider_id, model_id, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)
      `).run(planId, input.principalId, input.conversationId, input.sourceTurnId,
        input.goal, sha256(canonical), input.plannerPolicyVersion, input.providerId,
        input.modelId, now, now);
      for (const step of input.steps) {
        this.database.prepare(`
          INSERT INTO task_plan_steps (
            id, plan_id, principal_id, step_no, title, description,
            dependencies_json, verification_criteria_json, required_capability, risk_level,
            status, verification_status, evidence_refs_json, created_at, updated_at, tool_intent_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'not_started', '[]', ?, ?, ?)
        `).run(randomUUID(), planId, input.principalId, step.stepNo, step.title,
          step.description, JSON.stringify(step.dependencies),
          JSON.stringify(step.verificationCriteria), step.requiredCapability,
          step.riskLevel, now, now, step.toolIntent ? JSON.stringify(step.toolIntent) : null);
      }
      this.appendEvent({ planId, principalId: input.principalId, eventType: "plan_proposed",
        actorType: "agent", actorId: "guifen-core", payload: { sourceTurnId: input.sourceTurnId },
        now });
      this.writeCheckpoint(planId, input.principalId, now);
    });
    save.immediate();
    const result = this.getPlan(input.principalId, planId);
    if (!result) throw new Error("TASK_PLAN_CREATE_FAILED");
    return result;
  }

  getPlan(principalId: string, planId: string): TaskPlanRecord | null {
    return this.mapChecked(planId, principalId);
  }

  getPlanBySourceTurn(principalId: string, sourceTurnId: string): TaskPlanRecord | null {
    const row = this.database.prepare(
      "SELECT id FROM task_plans WHERE principal_id = ? AND source_turn_id = ?"
    ).get(principalId, sourceTurnId) as { id: string } | undefined;
    return row ? this.getPlan(principalId, row.id) : null;
  }

  listPlans(principalId: string, limit = 20): TaskPlanRecord[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("TASK_PLAN_LIMIT_INVALID");
    const rows = this.database.prepare(
      "SELECT id FROM task_plans WHERE principal_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?"
    ).all(principalId, limit) as Array<{ id: string }>;
    return rows.map(row => this.getPlan(principalId, row.id)).filter((plan): plan is TaskPlanRecord => plan !== null);
  }

  getCurrentPlan(principalId: string, conversationId: string): TaskPlanRecord | null {
    const row = this.database.prepare(`
      SELECT id FROM task_plans
      WHERE principal_id = ? AND conversation_id = ? AND status IN ('proposed', 'active', 'blocked')
      ORDER BY updated_at DESC, id DESC LIMIT 1
    `).get(principalId, conversationId) as { id: string } | undefined;
    return row ? this.getPlan(principalId, row.id) : null;
  }

  acceptPlan(principalId: string, planId: string, expectedHash: string, confirmation: string, actorId: string): TaskPlanRecord {
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      const current = this.getPlan(principalId, planId);
      if (!current) throw new Error("TASK_PLAN_NOT_FOUND");
      if (current.status !== "proposed") throw new Error("TASK_PLAN_NOT_PROPOSED");
      if (current.planSha256 !== expectedHash) throw new Error("TASK_PLAN_HASH_MISMATCH");
      if (confirmation !== "ACCEPT PLAN " + planId) throw new Error("TASK_PLAN_CONFIRMATION_REQUIRED");
      this.database.prepare("UPDATE task_plans SET status = 'active', accepted_at = ?, updated_at = ? WHERE id = ? AND principal_id = ?")
        .run(now, now, planId, principalId);
      for (const step of current.steps.filter(item => item.dependencies.length === 0)) {
        this.database.prepare("UPDATE task_plan_steps SET status = 'ready', updated_at = ? WHERE id = ? AND principal_id = ?")
          .run(now, step.id, principalId);
      }
      this.appendEvent({ planId, principalId, eventType: "plan_accepted", actorType: "user",
        actorId, payload: { planSha256: expectedHash }, now });
      this.writeCheckpoint(planId, principalId, now);
    });
    apply.immediate();
    const result = this.getPlan(principalId, planId);
    if (!result) throw new Error("TASK_PLAN_NOT_FOUND");
    return result;
  }

  startStep(principalId: string, planId: string, stepId: string, actorId: string): TaskPlanRecord {
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      const plan = this.getPlan(principalId, planId);
      if (!plan) throw new Error("TASK_PLAN_NOT_FOUND");
      if (plan.status !== "active") throw new Error("TASK_PLAN_NOT_ACTIVE");
      const step = plan.steps.find(item => item.id === stepId);
      if (!step) throw new Error("TASK_PLAN_STEP_NOT_FOUND");
      if (step.status !== "ready") throw new Error("TASK_PLAN_STEP_NOT_READY");
      this.database.prepare("UPDATE task_plan_steps SET status = 'in_progress', updated_at = ? WHERE id = ? AND principal_id = ?")
        .run(now, stepId, principalId);
      this.appendEvent({ planId, principalId, stepId, eventType: "step_started",
        actorType: "user", actorId, now });
      this.writeCheckpoint(planId, principalId, now);
    });
    apply.immediate();
    return this.getPlan(principalId, planId)!;
  }

  recordStepObservation(input: {
    principalId: string; planId: string; stepId: string; actorId: string;
    resultSummary: string; evidenceRefs: readonly string[]; actorType?: "user" | "agent" | "system";
  }): TaskPlanRecord {
    if (input.resultSummary.trim().length < 1 || input.resultSummary.length > 2000 ||
        input.evidenceRefs.length < 1 || input.evidenceRefs.length > 10 ||
        input.evidenceRefs.some(ref => typeof ref !== "string" || !ref.trim() || ref.length > 500)) {
      throw new Error("TASK_PLAN_OBSERVATION_INVALID");
    }
    const planScope = this.database.prepare(
      "SELECT conversation_id FROM task_plans WHERE id = ? AND principal_id = ?"
    ).get(input.planId, input.principalId) as { conversation_id: string } | undefined;
    if (!planScope) throw new Error("TASK_PLAN_NOT_FOUND");
    for (const ref of input.evidenceRefs) {
      if (ref.startsWith("dialogue_turn:")) {
        const turnId = ref.slice("dialogue_turn:".length);
        const source = this.database.prepare(
          "SELECT 1 AS found FROM dialogue_turns WHERE id = ? AND principal_id = ? AND conversation_id = ?"
        ).get(turnId, input.principalId, planScope.conversation_id);
        if (!source) throw new Error("TASK_PLAN_EVIDENCE_NOT_FOUND_OR_OUT_OF_SCOPE");
      } else if (ref.startsWith("research_execution:")) {
        const executionId = ref.slice("research_execution:".length);
        const source = this.database.prepare(`
          SELECT e.tool_id, e.input_sha256, s.tool_intent_json
          FROM research_tool_executions e
          JOIN model_invocations mi ON mi.id = e.invocation_id
          JOIN task_plan_steps s ON s.id = e.task_plan_step_id AND s.id = ?
          WHERE e.id = ? AND e.task_plan_step_id = ? AND e.status IN ('succeeded', 'failed')
            AND mi.principal_id = ? AND mi.conversation_id = ?
        `).get(input.stepId, executionId, input.stepId, input.principalId, planScope.conversation_id) as
          { tool_id: string; input_sha256: string; tool_intent_json: string | null } | undefined;
        if (!source || !source.tool_intent_json) throw new Error("TASK_PLAN_EVIDENCE_NOT_FOUND_OR_OUT_OF_SCOPE");
        const plannedIntent = JSON.parse(source.tool_intent_json) as { toolId?: unknown; arguments?: unknown };
        if (plannedIntent.toolId !== source.tool_id ||
            source.input_sha256 !== sha256(JSON.stringify(plannedIntent.arguments))) {
          throw new Error("TASK_PLAN_EVIDENCE_TOOL_INTENT_MISMATCH");
        }
      } else {
        throw new Error("TASK_PLAN_EVIDENCE_REF_UNSUPPORTED");
      }
    }
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      const plan = this.getPlan(input.principalId, input.planId);
      if (!plan) throw new Error("TASK_PLAN_NOT_FOUND");
      const step = plan.steps.find(item => item.id === input.stepId);
      if (!step) throw new Error("TASK_PLAN_STEP_NOT_FOUND");
      if (plan.status !== "active" || step.status !== "in_progress") throw new Error("TASK_PLAN_STEP_NOT_IN_PROGRESS");
      const refs = [...new Set(input.evidenceRefs)];
      this.database.prepare(`
        UPDATE task_plan_steps SET status = 'awaiting_verification',
          verification_status = 'pending', result_summary = ?, evidence_refs_json = ?, updated_at = ?
        WHERE id = ? AND principal_id = ?
      `).run(input.resultSummary.trim(), JSON.stringify(refs), now, input.stepId, input.principalId);
      this.appendEvent({ planId: input.planId, principalId: input.principalId, stepId: input.stepId,
        eventType: "step_observed", actorType: input.actorType ?? "user", actorId: input.actorId,
        payload: { evidenceRefs: refs, resultSummary: input.resultSummary.trim() }, now });
      this.writeCheckpoint(input.planId, input.principalId, now);
    });
    apply.immediate();
    return this.getPlan(input.principalId, input.planId)!;
  }

  verifyStep(input: {
    principalId: string; planId: string; stepId: string; actorId: string;
    outcome: "passed" | "failed" | "needs_review"; confirmation: string;
  }): TaskPlanRecord {
    const expected = "VERIFY STEP " + input.stepId + " AS " + input.outcome.toUpperCase();
    if (input.confirmation !== expected) throw new Error("TASK_PLAN_VERIFICATION_CONFIRMATION_REQUIRED");
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      const plan = this.getPlan(input.principalId, input.planId);
      if (!plan) throw new Error("TASK_PLAN_NOT_FOUND");
      const step = plan.steps.find(item => item.id === input.stepId);
      if (!step) throw new Error("TASK_PLAN_STEP_NOT_FOUND");
      if (step.status !== "awaiting_verification" || step.evidenceRefs.length === 0) {
        throw new Error("TASK_PLAN_STEP_NOT_VERIFIABLE");
      }
      if (input.outcome === "passed") {
        this.database.prepare("UPDATE task_plan_steps SET status = 'completed', verification_status = 'human_confirmed', updated_at = ? WHERE id = ? AND principal_id = ?")
          .run(now, input.stepId, input.principalId);
      } else {
        this.database.prepare("UPDATE task_plan_steps SET status = 'blocked', verification_status = ?, updated_at = ? WHERE id = ? AND principal_id = ?")
          .run(input.outcome === "failed" ? "failed" : "pending", now, input.stepId, input.principalId);
        this.database.prepare("UPDATE task_plans SET status = 'blocked', updated_at = ? WHERE id = ? AND principal_id = ?")
          .run(now, input.planId, input.principalId);
      }
      if (input.outcome === "passed") {
        const refreshed = this.database.prepare(
          "SELECT step_no, dependencies_json FROM task_plan_steps WHERE plan_id = ? AND principal_id = ?"
        ).all(input.planId, input.principalId) as Array<{ step_no: number; dependencies_json: string }>;
        const completed = new Set((this.database.prepare(
          "SELECT step_no FROM task_plan_steps WHERE plan_id = ? AND principal_id = ? AND status = 'completed' AND verification_status IN ('passed', 'human_confirmed')"
        ).all(input.planId, input.principalId) as Array<{ step_no: number }>).map(row => row.step_no));
        for (const candidate of refreshed) {
          const deps = JSON.parse(candidate.dependencies_json) as number[];
          if (deps.length > 0 && deps.every(dep => completed.has(dep))) {
            this.database.prepare("UPDATE task_plan_steps SET status = 'ready', updated_at = ? WHERE plan_id = ? AND principal_id = ? AND step_no = ? AND status = 'pending'")
              .run(now, input.planId, input.principalId, candidate.step_no);
          }
        }
        const remaining = this.database.prepare(
          "SELECT COUNT(*) AS count FROM task_plan_steps WHERE plan_id = ? AND principal_id = ? AND status NOT IN ('completed', 'skipped')"
        ).get(input.planId, input.principalId) as { count: number };
        if (remaining.count === 0) {
          this.database.prepare("UPDATE task_plans SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ? AND principal_id = ?")
            .run(now, now, input.planId, input.principalId);
          this.appendEvent({ planId: input.planId, principalId: input.principalId,
            eventType: "plan_completed", actorType: "system", now });
          const completion = this.database.prepare(`
            SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'completed' AND verification_status = 'human_confirmed'
                AND json_array_length(evidence_refs_json) > 0 THEN 1 ELSE 0 END) AS verified
            FROM task_plan_steps WHERE plan_id = ? AND principal_id = ?
          `).get(input.planId, input.principalId) as { total: number; verified: number };
          // Only a fully completed plan whose every step has explicit human verification
          // becomes a positive Growth experience. Skipped or merely terminal plans do not.
          if (completion.total >= 2 && completion.verified === completion.total) {
            const planEvidence = this.database.prepare(
              "SELECT plan_sha256 FROM task_plans WHERE id = ? AND principal_id = ? AND status = 'completed'"
            ).get(input.planId, input.principalId) as { plan_sha256: string } | undefined;
            if (!planEvidence) throw new Error("TASK_PLAN_COMPLETION_EVIDENCE_MISSING");
            recordAutomaticGrowthExperience(this.database, {
              principalId: input.principalId,
              eventType: "activity_completed",
              subject: "用户验收完成的任务计划",
              summary: "任务计划已完成；" + completion.verified + " 个步骤均有用户确认和证据引用。",
              evidenceKind: "user_confirmation",
              evidenceRef: "task_plan:" + input.planId,
              details: {
                planId: input.planId,
                planSha256: planEvidence.plan_sha256,
                totalSteps: completion.total,
                userVerifiedSteps: completion.verified
              },
              actorType: "user",
              actorId: input.actorId,
              verificationStatus: "user_confirmed",
              verifiedBy: input.actorId,
              occurredAt: now
            });
          }
        }
      }
      this.appendEvent({ planId: input.planId, principalId: input.principalId, stepId: input.stepId,
        eventType: input.outcome === "passed" ? "step_verified" : "step_failed",
        actorType: "user", actorId: input.actorId, payload: { outcome: input.outcome }, now });
      this.writeCheckpoint(input.planId, input.principalId, now);
    });
    apply.immediate();
    return this.getPlan(input.principalId, input.planId)!;
  }

  reopenStep(principalId: string, planId: string, stepId: string, actorId: string, confirmation: string): TaskPlanRecord {
    if (confirmation !== "REOPEN STEP " + stepId) throw new Error("TASK_PLAN_REOPEN_CONFIRMATION_REQUIRED");
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      const plan = this.getPlan(principalId, planId);
      if (!plan) throw new Error("TASK_PLAN_NOT_FOUND");
      if (plan.status !== "blocked") throw new Error("TASK_PLAN_NOT_BLOCKED");
      const step = plan.steps.find(item => item.id === stepId);
      if (!step || step.status !== "blocked") throw new Error("TASK_PLAN_STEP_NOT_BLOCKED");
      const completed = new Set(plan.steps.filter(item =>
        item.status === "completed" && item.verificationStatus === "human_confirmed"
      ).map(item => item.stepNo));
      const dependenciesReady = step.dependencies.every(dep => completed.has(dep));
      this.database.prepare(`
        UPDATE task_plan_steps SET status = ?, verification_status = 'not_started',
          result_summary = NULL, evidence_refs_json = '[]', updated_at = ?
        WHERE id = ? AND principal_id = ?
      `).run(dependenciesReady ? "ready" : "pending", now, stepId, principalId);
      this.database.prepare("UPDATE task_plans SET status = 'active', updated_at = ? WHERE id = ? AND principal_id = ?")
        .run(now, planId, principalId);
      this.appendEvent({ planId, principalId, stepId, eventType: "step_unblocked",
        actorType: "user", actorId, payload: { previousResult: step.resultSummary }, now });
      this.writeCheckpoint(planId, principalId, now);
    });
    apply.immediate();
    return this.getPlan(principalId, planId)!;
  }

  recoverInterruptedExecutions(): number {
    const interrupted = this.database.prepare(`
      SELECT s.id AS step_id, s.plan_id, s.principal_id, s.tool_intent_json
      FROM task_plan_steps s
      JOIN task_plans p ON p.id = s.plan_id AND p.principal_id = s.principal_id
      WHERE s.status = 'in_progress'
      ORDER BY s.updated_at, s.id
    `).all() as Array<{ step_id: string; plan_id: string; principal_id: string; tool_intent_json: string | null }>;
    let recovered = 0;
    for (const item of interrupted) {
      const execution = this.database.prepare(`
        SELECT id, status, tool_id, input_sha256 FROM research_tool_executions
        WHERE task_plan_step_id = ?
        ORDER BY started_at DESC, sequence_no DESC LIMIT 1
      `).get(item.step_id) as { id: string; status: string; tool_id: string; input_sha256: string } | undefined;
      const intent = item.tool_intent_json
        ? JSON.parse(item.tool_intent_json) as { toolId?: unknown; arguments?: unknown } : null;
      const executionMatchesIntent = Boolean(execution && intent &&
        execution.tool_id === intent.toolId &&
        execution.input_sha256 === sha256(JSON.stringify(intent.arguments)));
      const now = new Date().toISOString();
      const apply = this.database.transaction(() => {
        if (execution && executionMatchesIntent && (execution.status === "succeeded" || execution.status === "failed")) {
          this.database.prepare(`
            UPDATE task_plan_steps SET status = 'awaiting_verification',
              verification_status = 'pending',
              result_summary = ?, evidence_refs_json = ?, updated_at = ?
            WHERE id = ? AND principal_id = ? AND status = 'in_progress'
          `).run(
            "Core 重启后从研究执行审计恢复结果；请检查原始执行记录后再确认。",
            JSON.stringify(["research_execution:" + execution.id]),
            now, item.step_id, item.principal_id
          );
          this.appendEvent({
            planId: item.plan_id, principalId: item.principal_id, stepId: item.step_id,
            eventType: "step_observed", actorType: "system",
            payload: { recovered: true, executionId: execution.id, executionStatus: execution.status },
            now
          });
        } else {
          this.database.prepare(`
            UPDATE task_plan_steps SET status = 'blocked', verification_status = 'failed',
              result_summary = ?, updated_at = ?
            WHERE id = ? AND principal_id = ? AND status = 'in_progress'
          `).run(
            "Core 重启时工具执行结果无法确认；为避免重复执行，步骤已阻塞，需人工检查。",
            now, item.step_id, item.principal_id
          );
          this.database.prepare("UPDATE task_plans SET status = 'blocked', updated_at = ? WHERE id = ? AND principal_id = ?")
            .run(now, item.plan_id, item.principal_id);
          this.appendEvent({
            planId: item.plan_id, principalId: item.principal_id, stepId: item.step_id,
            eventType: "step_failed", actorType: "system",
            payload: { recovered: true, executionId: execution?.id ?? null, executionStatus: execution?.status ?? "missing", automaticRetry: false },
            now
          });
        }
        this.writeCheckpoint(item.plan_id, item.principal_id, now);
      });
      apply.immediate();
      recovered += 1;
    }
    return recovered;
  }

  listEvents(principalId: string, planId: string): Array<Record<string, unknown>> {
    if (!this.getPlan(principalId, planId)) return [];
    const rows = this.database.prepare(`
      SELECT id, step_id AS stepId, event_type AS eventType, actor_type AS actorType,
        actor_id AS actorId, payload_json AS payload, created_at AS createdAt
      FROM task_plan_events WHERE plan_id = ? AND principal_id = ?
      ORDER BY created_at, id
    `).all(planId, principalId) as Array<Record<string, unknown>>;
    return rows.map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }));
  }
}
