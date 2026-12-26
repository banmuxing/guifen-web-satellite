import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelTokenBudgetAuditMigrationV31: CoreMigration = {
  version: 31,
  name: "model_token_budget_diagnostics",
  up(database: CoreDatabase): void {
    database.exec(`
      ALTER TABLE model_request_audits
        ADD COLUMN max_output_tokens INTEGER
          CHECK(max_output_tokens IS NULL OR max_output_tokens >= 1);
      ALTER TABLE model_request_audits
        ADD COLUMN estimated_input_tokens INTEGER
          CHECK(estimated_input_tokens IS NULL OR estimated_input_tokens >= 0);
      ALTER TABLE model_request_audits
        ADD COLUMN token_estimation_method TEXT;
    `);
  }
};
