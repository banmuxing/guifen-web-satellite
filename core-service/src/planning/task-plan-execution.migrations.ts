import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const taskPlanReadOnlyExecutionMigrationV26: CoreMigration = {
  version: 26,
  name: "task_plan_readonly_tool_intents_and_execution_linkage",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE task_plan_steps
        ADD COLUMN tool_intent_json TEXT CHECK(tool_intent_json IS NULL OR json_valid(tool_intent_json));

      ALTER TABLE research_tool_executions
        ADD COLUMN task_plan_step_id TEXT REFERENCES task_plan_steps(id) ON DELETE RESTRICT;

      CREATE INDEX research_tool_executions_task_plan_step
        ON research_tool_executions(task_plan_step_id, started_at DESC);
    `);
  }
};
