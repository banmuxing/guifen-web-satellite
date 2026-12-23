import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import type { ModelRouteDecision } from "./model-routing.js";

export interface ModelRoutingSettings {
  readonly enabled: boolean;
  readonly qualityRoutingEnabled: boolean;
  readonly updatedAt: string | null;
}

export class ModelRoutingRepository {
  constructor(private readonly database: CoreDatabase) {}

  getSettings(): ModelRoutingSettings {
    const row = this.database.prepare(
      "SELECT enabled, quality_routing_enabled, updated_at FROM model_routing_settings WHERE singleton_id = 1"
    ).get() as { enabled: number; quality_routing_enabled: number; updated_at: string } | undefined;
    return row ? { enabled: row.enabled === 1, qualityRoutingEnabled: row.quality_routing_enabled === 1, updatedAt: row.updated_at } : { enabled: false, qualityRoutingEnabled: false, updatedAt: null };
  }

  setEnabled(enabled: boolean, actorId: string): ModelRoutingSettings {
    if (typeof enabled !== "boolean" || !/^[A-Za-z0-9._:-]{1,128}$/.test(actorId)) {
      throw new Error("CORE_MODEL_ROUTING_SETTINGS_INVALID");
    }
    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const previous = this.getSettings();
      this.database.prepare(`
        INSERT INTO model_routing_settings (singleton_id, enabled, updated_at, actor_id)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(singleton_id) DO UPDATE SET
          enabled = excluded.enabled, updated_at = excluded.updated_at, actor_id = excluded.actor_id
      `).run(enabled ? 1 : 0, now, actorId);
      this.database.prepare(`
        INSERT INTO model_routing_setting_audits (id, previous_enabled, next_enabled, actor_id, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(randomUUID(), previous.enabled ? 1 : 0, enabled ? 1 : 0, actorId, now);
    });
    save.immediate();
    return this.getSettings();
  }

  setQualityRoutingEnabled(enabled: boolean, actorId: string): ModelRoutingSettings {
    if (typeof enabled !== "boolean" || !/^[A-Za-z0-9._:-]{1,128}$/.test(actorId)) {
      throw new Error("CORE_MODEL_QUALITY_ROUTING_SETTINGS_INVALID");
    }
    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const previous = this.getSettings();
      this.database.prepare(`
        INSERT INTO model_routing_settings (singleton_id, enabled, quality_routing_enabled, updated_at, actor_id)
        VALUES (1, 0, ?, ?, ?)
        ON CONFLICT(singleton_id) DO UPDATE SET
          quality_routing_enabled = excluded.quality_routing_enabled,
          updated_at = excluded.updated_at, actor_id = excluded.actor_id
      `).run(enabled ? 1 : 0, now, actorId);
      this.database.prepare(`
        INSERT INTO model_quality_routing_audits (id, previous_enabled, next_enabled, actor_id, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(randomUUID(), previous.qualityRoutingEnabled ? 1 : 0, enabled ? 1 : 0, actorId, now);
    });
    save.immediate();
    return this.getSettings();
  }

  recordDecision(requestId: string, decision: ModelRouteDecision): void {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(requestId)) throw new Error("CORE_MODEL_ROUTING_REQUEST_ID_INVALID");
    const attempt = this.database.prepare(
      "SELECT COALESCE(MAX(attempt_no), -1) + 1 AS attempt_no FROM model_route_decisions WHERE request_id = ?"
    ).get(requestId) as { attempt_no: number };
    this.database.prepare(`
      INSERT INTO model_route_decisions (
        id, request_id, attempt_no, policy_version, routing_mode, task_type,
        complexity, provider_id, requested_model_id, selected_model_id, reason, reasoning_mode, max_output_tokens, quality_profile_id, quality_score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(), requestId, attempt.attempt_no, decision.policyVersion, decision.mode,
      decision.taskType, decision.complexity, decision.providerId,
      decision.requestedModelId.slice(0, 128), decision.selectedModelId.slice(0, 128),
      decision.reason.slice(0, 160), decision.reasoningMode ?? null, decision.maxOutputTokens ?? null,
      decision.qualityProfileId ?? null, decision.qualityScore ?? null, new Date().toISOString()
    );
  }

  recordBudgetGate(requestId: string, result: "not_enforced" | "allowed" | "blocked", errorCode: string | null = null): void {
    const row = this.database.prepare(
      "SELECT id FROM model_route_decisions WHERE request_id = ? ORDER BY attempt_no DESC LIMIT 1"
    ).get(requestId) as { id: string } | undefined;
    if (!row) return;
    this.database.prepare(`
      INSERT INTO model_route_budget_gates (route_decision_id, result, error_code, checked_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(route_decision_id) DO UPDATE SET
        result = excluded.result, error_code = excluded.error_code, checked_at = excluded.checked_at
    `).run(row.id, result, errorCode?.slice(0, 96) ?? null, new Date().toISOString());
  }

  listDecisions(limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("CORE_MODEL_ROUTING_LIMIT_INVALID");
    const rows = this.database.prepare(`
      SELECT id, request_id, attempt_no, policy_version, routing_mode, task_type,
        complexity, provider_id, requested_model_id, selected_model_id, reason, reasoning_mode, max_output_tokens, quality_profile_id, quality_score, created_at, gate.result AS budget_gate_result, gate.error_code AS budget_gate_error_code
      FROM model_route_decisions
      LEFT JOIN model_route_budget_gates gate ON gate.route_decision_id = model_route_decisions.id
      ORDER BY model_route_decisions.created_at DESC, model_route_decisions.attempt_no DESC LIMIT ?
    `).all(limit) as Array<{
      id: string; request_id: string; attempt_no: number; policy_version: string;
      routing_mode: string; task_type: string; complexity: string; provider_id: string;
      requested_model_id: string; selected_model_id: string; reason: string; reasoning_mode: "enabled" | null; max_output_tokens: number | null; quality_profile_id: string | null; quality_score: number | null; created_at: string; budget_gate_result: "not_enforced" | "allowed" | "blocked" | null; budget_gate_error_code: string | null;
    }>;
    return rows.map(row => ({
      id: row.id, requestId: row.request_id, attemptNo: row.attempt_no,
      policyVersion: row.policy_version, mode: row.routing_mode, taskType: row.task_type,
      complexity: row.complexity, providerId: row.provider_id,
      requestedModelId: row.requested_model_id, selectedModelId: row.selected_model_id,
      reason: row.reason, reasoningMode: row.reasoning_mode, maxOutputTokens: row.max_output_tokens,
      qualityProfileId: row.quality_profile_id, qualityScore: row.quality_score, budgetGateResult: row.budget_gate_result, budgetGateErrorCode: row.budget_gate_error_code, createdAt: row.created_at
    }));
  }
}
