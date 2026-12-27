import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { identityMigrationV1 } from "./identity/identity.migrations.js";
import { dialogueMigrationV2 } from "./dialogue/dialogue.migrations.js";
import { cognitionMigrationV3 } from "./cognition/cognition.migrations.js";
import { memoryMigrationV4, memorySearchMigrationV5, memoryDeletionLedgerMigrationV7 } from "./memory/memory.migrations.js";
import { cognitionMemoryContextMigrationV6 } from "./cognition/cognition.migrations.js";
import { runMigrations, type CoreMigration } from "./migrations.js";
import { deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10 } from "./device/device.migrations.js";
import { coreAdminMigrationV11 } from "./admin/admin.migrations.js";
import { growthProvenanceMigrationV12 } from "./growth/growth.migrations.js";
import { growthAuditPrincipalScopeMigrationV13 } from "./growth/growth-audit-scope.migrations.js";
import { modelCredentialMigrationV14 } from "./model/model.migrations.js";
import { modelRuntimeSelectionMigrationV15 } from "./model/model-runtime-selection.migrations.js";
import { modelBudgetMigrationV16 } from "./model/model-budget.migrations.js";
import { modelMultiProviderMigrationV17 } from "./model/model-multi-provider.migrations.js";
import { researchToolExecutionMigrationV18 } from "./cognition/research-execution.migrations.js";
import { dialogueDeliveryDispositionMigrationV19 } from "./dialogue/dialogue-delivery-disposition.migrations.js";
import { modelRequestAuditMigrationV20 } from "./model/model-request-audit.migrations.js";
import { modelRequestSourceHashAuditMigrationV21 } from "./model/model-request-source-hash-audit.migrations.js";
import { modelToolCallAuditMigrationV22 } from "./model/model-tool-call-audit.migrations.js";
import { memorySearchAuditMigrationV23 } from "./cognition/memory-search-audit.migrations.js";
import { cognitionContinuityRuntimeMigrationV24 } from "./cognition/cognition-continuity.migrations.js";
import { taskPlanningMigrationV25 } from "./planning/task-planning.migrations.js";
import { taskPlanReadOnlyExecutionMigrationV26 } from "./planning/task-plan-execution.migrations.js";
import { memoryReflectionMigrationV27 } from "./memory/memory-reflection.migrations.js";
import { modelRoutingMigrationV28, modelRoutingBudgetGateMigrationV29 } from "./model/model-routing.migrations.js";
import { modelOllamaProviderMigrationV30 } from "./model/model-ollama-provider.migrations.js";
import { modelTokenBudgetAuditMigrationV31 } from "./model/model-token-budget-audit.migrations.js";
import { modelRequestContextManifestMigrationV32 } from "./model/model-request-context-manifest.migrations.js";
import { growthExperienceLedgerMigrationV33 } from "./growth/growth-experience.migrations.js";
import { growthReflectionMigrationV34 } from "./growth/growth-reflection.migrations.js";

export const coreMigrations: CoreMigration[] = [
  identityMigrationV1, dialogueMigrationV2, cognitionMigrationV3, memoryMigrationV4,
  memorySearchMigrationV5, cognitionMemoryContextMigrationV6, memoryDeletionLedgerMigrationV7,
  deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10,
  coreAdminMigrationV11, growthProvenanceMigrationV12, growthAuditPrincipalScopeMigrationV13,
  modelCredentialMigrationV14, modelRuntimeSelectionMigrationV15, modelBudgetMigrationV16,
  modelMultiProviderMigrationV17, researchToolExecutionMigrationV18,
  dialogueDeliveryDispositionMigrationV19, modelRequestAuditMigrationV20,
  modelRequestSourceHashAuditMigrationV21, modelToolCallAuditMigrationV22, memorySearchAuditMigrationV23,
  cognitionContinuityRuntimeMigrationV24, taskPlanningMigrationV25,
  taskPlanReadOnlyExecutionMigrationV26,
  memoryReflectionMigrationV27,
  modelRoutingMigrationV28,
  modelRoutingBudgetGateMigrationV29,
  modelOllamaProviderMigrationV30,
  modelTokenBudgetAuditMigrationV31,
  modelRequestContextManifestMigrationV32,
  growthExperienceLedgerMigrationV33,
  growthReflectionMigrationV34
];

export type CoreDatabase = InstanceType<typeof Database>;

export function openDatabase(databasePath: string): CoreDatabase {
  if (databasePath !== ":memory:") {
    mkdirSync(dirname(databasePath), { recursive: true });
  }

  const database = new Database(databasePath);
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  database.pragma("synchronous = NORMAL");
  database.pragma("journal_mode = WAL");

  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  try {
    runMigrations(database, coreMigrations);
  } catch (error) {
    database.close();
    throw error;
  }

  return database;
}

export function openExistingDatabaseForAdminWrite(databasePath: string): CoreDatabase {
  const database = new Database(databasePath, { fileMustExist: true });
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  database.pragma("synchronous = NORMAL");
  return database;
}

export function openDatabaseReadOnly(databasePath: string): CoreDatabase {
  const database = new Database(databasePath, {
    readonly: true,
    fileMustExist: true
  });
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  database.pragma("query_only = ON");
  return database;
}

export function checkDatabase(database: CoreDatabase): void {
  const result = database.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
  if (result?.ok !== 1) {
    throw new Error("Core database health probe failed");
  }
}
