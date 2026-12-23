import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const taskPlanningMigrationV25: CoreMigration = {
  version: 25,
  name: "durable_reasoning_task_plans_steps_events_checkpoints",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE task_plans (
        id TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
        source_turn_id TEXT NOT NULL REFERENCES dialogue_turns(id) ON DELETE RESTRICT,
        goal TEXT NOT NULL CHECK(length(trim(goal)) BETWEEN 1 AND 2000),
        plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256) = 64),
        planner_policy_version INTEGER NOT NULL CHECK(planner_policy_version > 0),
        provider_id TEXT,
        model_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('proposed', 'active', 'blocked', 'completed', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        accepted_at TEXT,
        completed_at TEXT,
        UNIQUE(principal_id, source_turn_id),
        UNIQUE(id, principal_id)
      );

      CREATE INDEX task_plans_principal_status_updated
        ON task_plans(principal_id, status, updated_at DESC);

      CREATE TABLE task_plan_steps (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        step_no INTEGER NOT NULL CHECK(step_no BETWEEN 1 AND 12),
        title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 160),
        description TEXT NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 1200),
        dependencies_json TEXT NOT NULL CHECK(json_valid(dependencies_json)),
        verification_criteria_json TEXT NOT NULL CHECK(json_valid(verification_criteria_json)),
        required_capability TEXT NOT NULL CHECK(required_capability IN ('reasoning', 'public_read', 'user_action')),
        risk_level TEXT NOT NULL CHECK(risk_level IN ('read_only', 'user_confirmation', 'high_risk')),
        status TEXT NOT NULL CHECK(status IN ('pending', 'ready', 'in_progress', 'awaiting_verification', 'blocked', 'completed', 'failed', 'skipped')),
        verification_status TEXT NOT NULL CHECK(verification_status IN ('not_started', 'pending', 'passed', 'failed', 'human_confirmed')),
        result_summary TEXT,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(evidence_refs_json)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(plan_id, step_no),
        UNIQUE(id, principal_id),
        FOREIGN KEY(plan_id, principal_id) REFERENCES task_plans(id, principal_id) ON DELETE RESTRICT
      );

      CREATE INDEX task_plan_steps_plan_order
        ON task_plan_steps(plan_id, step_no);

      CREATE TABLE task_plan_events (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        step_id TEXT,
        event_type TEXT NOT NULL CHECK(event_type IN (
          'plan_proposed', 'plan_accepted', 'plan_blocked', 'plan_cancelled',
          'step_started', 'step_observed', 'step_verified', 'step_failed',
          'step_unblocked', 'plan_completed'
        )),
        actor_type TEXT NOT NULL CHECK(actor_type IN ('user', 'agent', 'system')),
        actor_id TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
        created_at TEXT NOT NULL,
        FOREIGN KEY(plan_id, principal_id) REFERENCES task_plans(id, principal_id) ON DELETE RESTRICT,
        FOREIGN KEY(step_id, principal_id) REFERENCES task_plan_steps(id, principal_id) ON DELETE RESTRICT
      );

      CREATE INDEX task_plan_events_plan_created
        ON task_plan_events(plan_id, created_at, id);

      CREATE TABLE task_plan_checkpoints (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision > 0),
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        state_sha256 TEXT NOT NULL CHECK(length(state_sha256) = 64),
        created_at TEXT NOT NULL,
        UNIQUE(plan_id, revision),
        FOREIGN KEY(plan_id, principal_id) REFERENCES task_plans(id, principal_id) ON DELETE RESTRICT
      );

      CREATE INDEX task_plan_checkpoints_latest
        ON task_plan_checkpoints(plan_id, revision DESC);

      CREATE TRIGGER task_plan_events_no_update
      BEFORE UPDATE ON task_plan_events
      BEGIN
        SELECT RAISE(ABORT, 'task plan events are append-only');
      END;

      CREATE TRIGGER task_plan_events_no_delete
      BEFORE DELETE ON task_plan_events
      BEGIN
        SELECT RAISE(ABORT, 'task plan events are append-only');
      END;

      CREATE TRIGGER task_plan_checkpoints_no_update
      BEFORE UPDATE ON task_plan_checkpoints
      BEGIN
        SELECT RAISE(ABORT, 'task plan checkpoints are append-only');
      END;

      CREATE TRIGGER task_plan_checkpoints_no_delete
      BEFORE DELETE ON task_plan_checkpoints
      BEGIN
        SELECT RAISE(ABORT, 'task plan checkpoints are append-only');
      END;

      CREATE TRIGGER task_plan_source_scope_guard
      BEFORE INSERT ON task_plans
      WHEN NOT EXISTS (
        SELECT 1 FROM dialogue_turns t
        WHERE t.id = NEW.source_turn_id
          AND t.principal_id = NEW.principal_id
          AND t.conversation_id = NEW.conversation_id
      )
      BEGIN
        SELECT RAISE(ABORT, 'task plan source turn scope mismatch');
      END;
    `);
  }
};
