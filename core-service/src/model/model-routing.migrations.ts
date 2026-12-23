import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelRoutingMigrationV28: CoreMigration = {
  version: 28,
  name: "task_aware_model_routing_and_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_routing_settings (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
        updated_at TEXT NOT NULL,
        actor_id TEXT NOT NULL
      );
      CREATE TABLE model_routing_setting_audits (
        id TEXT PRIMARY KEY,
        previous_enabled INTEGER NOT NULL CHECK(previous_enabled IN (0, 1)),
        next_enabled INTEGER NOT NULL CHECK(next_enabled IN (0, 1)),
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX model_routing_setting_audits_created ON model_routing_setting_audits(created_at DESC);
      CREATE TABLE model_route_decisions (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        attempt_no INTEGER NOT NULL CHECK(attempt_no >= 0),
        policy_version TEXT NOT NULL,
        routing_mode TEXT NOT NULL CHECK(routing_mode IN ('disabled', 'automatic', 'provider_pinned', 'capability_pinned')),
        task_type TEXT NOT NULL CHECK(task_type IN ('conversation', 'tool_grounded', 'research', 'planning', 'complex_reasoning', 'reflection')),
        complexity TEXT NOT NULL CHECK(complexity IN ('low', 'medium', 'high')),
        provider_id TEXT NOT NULL,
        requested_model_id TEXT NOT NULL,
        selected_model_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        reasoning_mode TEXT CHECK(reasoning_mode IS NULL OR reasoning_mode IN ('enabled')),
        max_output_tokens INTEGER CHECK(max_output_tokens IS NULL OR max_output_tokens BETWEEN 1 AND 32768),
        created_at TEXT NOT NULL,
        UNIQUE(request_id, attempt_no)
      );
      CREATE INDEX model_route_decisions_created ON model_route_decisions(created_at DESC);
      CREATE INDEX model_route_decisions_request ON model_route_decisions(request_id, attempt_no);
    `);
  }
};

export const modelRoutingBudgetGateMigrationV29: CoreMigration = {
  version: 29,
  name: "model_route_budget_gate_audit",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_route_budget_gates (
        route_decision_id TEXT PRIMARY KEY REFERENCES model_route_decisions(id) ON DELETE CASCADE,
        result TEXT NOT NULL CHECK(result IN ('not_enforced', 'allowed', 'blocked')),
        error_code TEXT,
        checked_at TEXT NOT NULL
      );
      CREATE INDEX model_route_budget_gates_checked ON model_route_budget_gates(checked_at DESC);
    `);
  }
};
