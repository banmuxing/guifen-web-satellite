import assert from "node:assert/strict";
import { openDatabase } from "/app/dist/src/database.js";
import { DialogueService } from "/app/dist/src/dialogue/dialogue.service.js";
import { MemoryReflectionRepository } from "/app/dist/src/memory/memory-reflection.repository.js";
import { ModelBudgetGuard } from "/app/dist/src/model/model-budget.guard.js";
import { ModelBudgetRepository } from "/app/dist/src/model/model-budget.repository.js";
import { ModelRoutingRepository } from "/app/dist/src/model/model-routing.repository.js";
import { resolveModelRoute } from "/app/dist/src/model/model-routing.js";

if (process.env.GUIFEN_P54_ISOLATED_ACCEPTANCE !== "1") {
  throw new Error("REFUSING_TO_RUN_OUTSIDE_P54_ISOLATED_ACCEPTANCE");
}
const databasePath = process.env.CORE_DATABASE_PATH;
if (databasePath !== "/app/data/core.sqlite") {
  throw new Error("UNEXPECTED_ACCEPTANCE_DATABASE_PATH");
}

const database = openDatabase(databasePath);
const checks = [];
const record = (name, details = {}) => checks.push({ name, status: "passed", ...details });

try {
  const migration = database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get();
  assert.equal(migration.version, 29, "P5.4 acceptance requires schema migration v29");
  assert.equal(database.pragma("integrity_check", { simple: true }), "ok");
  assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM principals").get().count, 0,
    "acceptance volume must be fresh; tear it down before retrying");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_invocations").get().count, 0,
    "acceptance must not contain provider invocations");
  record("isolated_database_and_migrations", { schemaVersion: migration.version });

  const routing = new ModelRoutingRepository(database);
  assert.deepEqual(routing.getSettings(), { enabled: false, updatedAt: null });
  const disabled = resolveModelRoute({
    requestId: "p54-route-disabled",
    providerId: "deepseek",
    selectedModelId: "deepseek-flash",
    messages: [{ role: "user", content: "请分析并比较两个架构方案的约束与取舍。" }],
    enabled: routing.getSettings().enabled
  });
  assert.equal(disabled.mode, "disabled");
  assert.equal(disabled.selectedModelId, "deepseek-flash");

  routing.setEnabled(true, "p54-acceptance");
  const enabled = resolveModelRoute({
    requestId: "p54-route-enabled",
    providerId: "deepseek",
    selectedModelId: "deepseek-flash",
    messages: [{ role: "user", content: "请分析并比较两个架构方案的约束与取舍。" }],
    enabled: routing.getSettings().enabled
  });
  assert.equal(enabled.mode, "automatic");
  assert.equal(enabled.selectedModelId, "deepseek-v4-pro");
  routing.recordDecision("p54-route-enabled", enabled);
  routing.recordBudgetGate("p54-route-enabled", "not_enforced");
  const decisions = routing.listDecisions();
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].mode, "automatic");
  assert.equal(decisions[0].budgetGateResult, "not_enforced");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_routing_setting_audits").get().count, 1);
  record("model_routing_and_audit", {
    disabledKeepsSelectedModel: disabled.selectedModelId,
    enabledComplexTaskModel: enabled.selectedModelId,
    decisionAuditCount: decisions.length
  });

  const budgets = new ModelBudgetRepository(database);
  const guard = new ModelBudgetGuard(database, budgets);
  assert.deepEqual(budgets.getSettings(), {
    currency: "CNY", dailyLimitMicros: null, monthlyLimitMicros: null,
    hardLimitEnabled: false, updatedAt: null
  });
  assert.doesNotThrow(() => guard.assertAllowed("deepseek-flash", "p54-soft-budget"));
  budgets.setSettings({
    dailyLimitMicros: 0,
    monthlyLimitMicros: null,
    hardLimitEnabled: true
  }, "p54-acceptance");
  assert.throws(
    () => guard.assertAllowed("deepseek-flash", "p54-hard-budget"),
    (error) => error instanceof Error && error.message === "Daily model budget limit reached"
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_budget_audits").get().count, 1);
  record("budget_soft_and_hard_gate", {
    softModeAllowed: true,
    zeroLimitHardModeBlocked: true,
    budgetSettingsAuditCount: 1
  });

  const dialogue = new DialogueService(database);
  const principalId = "p54-isolated-principal";
  dialogue.provisionPrincipal(principalId);
  const conversation = dialogue.createConversation(principalId, "P5.4 isolated acceptance");
  const accepted = dialogue.acceptUserMessage(
    principalId, conversation.id, "p54-reflection-turn-1",
    "这是仅供隔离验收的项目上下文，不包含生产记忆。"
  );
  dialogue.markProcessing(principalId, accepted.turn.id);
  dialogue.completeAssistantMessage(principalId, accepted.turn.id, "收到。");

  const reflection = new MemoryReflectionRepository(database);
  assert.equal(reflection.getSettings(principalId).enabled, false);
  assert.equal(reflection.enqueueIfDue(principalId, conversation.id), null,
    "automatic reflection must remain disabled by default");
  const manual = reflection.enqueueManual({
    principalId, conversationId: conversation.id, actorId: "p54-acceptance"
  });
  assert.equal(manual.trigger, "manual");
  assert.equal(manual.status, "pending");
  const claimed = reflection.claimNext();
  assert.equal(claimed?.id, manual.id);
  assert.equal(claimed?.status, "running");
  assert.equal(reflection.recoverInterruptedRuns(), 1);
  assert.equal(reflection.getRun(principalId, manual.id)?.status, "indeterminate");
  assert.equal(reflection.claimNext(), null, "indeterminate runs must not be automatically reclaimed");
  record("reflection_manual_and_interruption_recovery", {
    automaticDefaultDisabled: true,
    manualRunClaimed: true,
    interruptedStatus: "indeterminate",
    automaticRetry: false
  });

  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_invocations").get().count, 0,
    "this suite must never invoke a provider");
  record("zero_provider_calls", { modelInvocationCount: 0, networkMode: "none" });

  process.stdout.write(JSON.stringify({
    suite: "P5.4 isolated Core acceptance",
    status: "passed",
    schemaVersion: migration.version,
    checks,
    providerCalls: 0,
    productionDataAccess: false
  }, null, 2) + "\n");
} finally {
  database.close();
}
