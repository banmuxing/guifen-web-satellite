import Fastify, { type FastifyInstance } from "fastify";
import { dirname, join } from "node:path";
import { checkDatabase, openDatabase } from "./database.js";
import {
  createConfiguredModelProvider,
  loadModelRuntimeConfig,
  type ModelRuntimeConfig
} from "./model/runtime-config.js";
import { ModelService } from "./model/model.service.js";
import type { FetchLike } from "./model/deepseek.adapter.js";
import { CognitionService } from "./cognition/cognition.service.js";
import { MemoryRepository } from "./memory/memory.repository.js";
import { MemoryService } from "./memory/memory.service.js";
import { CoreInternalMemoryReadAuthorization } from "./memory/internal-read-authorization.js";
import { MemoryDeletionLedger } from "./memory/memory.deletion-ledger.js";

export interface BuildAppOptions {
  databasePath?: string;
  logger?: boolean;
  modelConfig?: ModelRuntimeConfig;
  modelFetch?: FetchLike;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const modelConfig = options.modelConfig ?? loadModelRuntimeConfig();
  const modelProvider = createConfiguredModelProvider(modelConfig, options.modelFetch);
  const modelService = new ModelService(modelProvider, modelConfig);
  const databasePath =
    options.databasePath ?? process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = openDatabase(databasePath);
  const ledgerPath = process.env.CORE_MEMORY_DELETION_LEDGER_PATH ?? join(dirname(databasePath), "memory-deletion-ledger.jsonl");
  const deletionLedger = new MemoryDeletionLedger(database, ledgerPath);
  const memoryService = new MemoryService(
    new MemoryRepository(database, deletionLedger),
    new CoreInternalMemoryReadAuthorization()
  );
  const cognitionService = new CognitionService(database, modelService, memoryService);
  const app = Fastify({ logger: options.logger ?? true });

  app.decorate("modelProvider", modelProvider);
  app.decorate("modelService", modelService);
  app.decorate("memoryService", memoryService);
  app.decorate("memoryDeletionLedger", deletionLedger);
  app.decorate("cognitionService", cognitionService);

  app.addHook("onClose", async () => {
    database.close();
  });

  app.get("/health/live", async () => ({
    status: "alive",
    service: "guifen-core"
  }));

  app.get("/health/ready", async (_request, reply) => {
    try {
      checkDatabase(database);
    } catch {
      return reply.code(503).send({
        status: "not_ready",
        service: "guifen-core",
        database: "unavailable",
        memoryLedger: "unknown"
      });
    }
    try {
      deletionLedger.assertReady();
    } catch {
      return reply.code(503).send({
        status: "not_ready",
        service: "guifen-core",
        database: "ok",
        memoryLedger: "unavailable"
      });
    }
    return {
      status: "ready",
      service: "guifen-core",
      database: "ok",
      memoryLedger: "ok"
    };
  });

  return app;
}
