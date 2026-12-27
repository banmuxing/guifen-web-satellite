import Fastify, { type FastifyInstance } from "fastify";
import { dirname, join } from "node:path";
import { checkDatabase, openDatabase } from "./database.js";
import {
  createConfiguredModelProvider,
  loadModelRuntimeConfig,
  type ModelRuntimeConfig
} from "./model/runtime-config.js";
import { ModelService } from "./model/model.service.js";
import type { ModelProvider } from "./model/model.provider.js";
import type { ModelRequest } from "./model/model.types.js";
import type { FetchLike } from "./model/deepseek.adapter.js";
import { CognitionService } from "./cognition/cognition.service.js";
import { MemoryRepository } from "./memory/memory.repository.js";
import { MemoryService } from "./memory/memory.service.js";
import { CoreInternalMemoryReadAuthorization } from "./memory/internal-read-authorization.js";
import { CoreInternalMemoryReflectionAuthorization } from "./memory/internal-reflection-authorization.js";
import { MemoryReflectionRepository } from "./memory/memory-reflection.repository.js";
import { MemoryReflectionService } from "./memory/memory-reflection.service.js";
import { MemoryDeletionLedger } from "./memory/memory.deletion-ledger.js";
import { DeviceService } from "./device/device.service.js";
import { registerDeviceRoutes } from "./device/device.routes.js";
import { DialogueService } from "./dialogue/dialogue.service.js";
import { registerDialogueRoutes } from "./dialogue/dialogue.routes.js";
import { registerMemoryRoutes } from "./memory/memory.routes.js";
import { registerAdminRoutes } from "./admin/admin.routes.js";
import { IdentityService } from "./identity/identity.service.js";
import { loadCredentialMasterKeyFile } from "./model/provider-secret-encryption.js";
import { ModelCredentialRepository } from "./model/model-credential.repository.js";
import { ModelRuntimeSettingsRepository } from "./model/model-runtime-settings.repository.js";
import { ModelBudgetRepository } from "./model/model-budget.repository.js";
import { ModelBudgetGuard } from "./model/model-budget.guard.js";
import { ModelRequestAuditRepository } from "./model/model-request-audit.repository.js";
import { ModelRoutingRepository } from "./model/model-routing.repository.js";
import { resolveModelRoute } from "./model/model-routing.js";
import { ExternalToolRegistry } from "./external-tools/external-tool.registry.js";
import { createWeatherTool } from "./external-tools/weather.tool.js";
import { SearXNGSearchProvider } from "./research/searxng.provider.js";
import { createResearchTools } from "./research/research.tools.js";
import { TaskPlanRepository } from "./planning/task-plan.repository.js";
import { GrowthReflectionRepository } from "./growth/growth-reflection.repository.js";
import { GrowthReflectionService } from "./growth/growth-reflection.service.js";
import { registerAdminGrowthReflectionRoutes } from "./admin/admin-growth-reflection.routes.js";

export interface BuildAppOptions {
  databasePath?: string;
  logger?: boolean;
  modelConfig?: ModelRuntimeConfig;
  modelFetch?: FetchLike;
  credentialMasterKey?: Uint8Array;
  allowedOrigin?: string;
  buildCommitSha?: string;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const modelConfig = options.modelConfig ?? loadModelRuntimeConfig();
  const masterKeyFile = process.env.CORE_CREDENTIAL_MASTER_KEY_FILE?.trim();
  const loadedCredentialMasterKey = options.credentialMasterKey === undefined && masterKeyFile
    ? loadCredentialMasterKeyFile(masterKeyFile)
    : undefined;
  const credentialMasterKey = options.credentialMasterKey ?? loadedCredentialMasterKey;
  const databasePath =
    options.databasePath ?? process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = openDatabase(databasePath);
  const ledgerPath = process.env.CORE_MEMORY_DELETION_LEDGER_PATH ?? join(dirname(databasePath), "memory-deletion-ledger.jsonl");
  const deletionLedger = new MemoryDeletionLedger(database, ledgerPath);
  const modelRuntimeSettings = new ModelRuntimeSettingsRepository(database);
  const modelBudgets = new ModelBudgetRepository(database);
  const modelBudgetGuard = new ModelBudgetGuard(database, modelBudgets);
  const modelCredentialRepository = new ModelCredentialRepository(database, credentialMasterKey);
  loadedCredentialMasterKey?.fill(0);
  const modelRuntimeSelection = modelRuntimeSettings.getSelection();
  const storedProviderKey = modelRuntimeSelection.providerId === "ollama"
    ? null
    : modelCredentialRepository.masterKeyAvailable
      ? modelCredentialRepository.getProviderSecret(modelRuntimeSelection.providerId)
      : null;
  const runtimeModelConfig = modelRuntimeSelection.providerId === "deepseek" && storedProviderKey
    ? { ...modelConfig, deepseekApiKey: storedProviderKey, deepseekModelId: modelRuntimeSelection.modelId }
    : { ...modelConfig, deepseekModelId: modelRuntimeSelection.modelId };
  const modelProvider = createConfiguredModelProvider(
    runtimeModelConfig, options.modelFetch, modelRuntimeSelection.providerId,
    modelRuntimeSelection.modelId, storedProviderKey ?? (modelRuntimeSelection.providerId === "deepseek" ? modelConfig.deepseekApiKey : undefined)
  );
  const modelService = new ModelService(modelProvider, runtimeModelConfig);
  const modelRequestAuditRepository = new ModelRequestAuditRepository(database);
  const modelRoutingRepository = new ModelRoutingRepository(database);
  const taskPlanRepository = new TaskPlanRepository(database);
  modelService.setRequestAuditFactory((request, providerId) => modelRequestAuditRepository.begin(request, providerId));
  modelService.setRoutingResolver(input => {
    const decision = resolveModelRoute({ ...input, enabled: modelRoutingRepository.getSettings().enabled });
    modelRoutingRepository.recordDecision(input.requestId, decision);
    return decision;
  });
  modelService.setSelectedModelId(modelRuntimeSelection.modelId);
  modelService.setPreflightGuard((modelId, requestId, providerId) => {
    const hardLimitEnabled = modelBudgets.getSettings().hardLimitEnabled;
    try {
      modelBudgetGuard.assertAllowed(modelId, requestId, providerId);
      modelRoutingRepository.recordBudgetGate(requestId, hardLimitEnabled ? "allowed" : "not_enforced");
    } catch (error) {
      const diagnosticCode = typeof error === "object" && error !== null && "diagnosticCode" in error
        ? String((error as { diagnosticCode?: unknown }).diagnosticCode ?? "budget_preflight_rejected")
        : "budget_preflight_rejected";
      modelRoutingRepository.recordBudgetGate(requestId, "blocked", diagnosticCode);
      throw error;
    }
  });
  const modelProviderFacade: ModelProvider = {
    get providerId() { return modelService.providerId; },
    generate: (request: ModelRequest) => modelService.generate({
      requestId: request.requestId,
      messages: request.messages,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.tools === undefined ? {} : { tools: request.tools }),
      ...(request.webSearch === undefined ? {} : { webSearch: request.webSearch }),
      ...(request.allowUnexposedToolCalls === undefined ? {} : { allowUnexposedToolCalls: request.allowUnexposedToolCalls })
    }),
    stream: (request: ModelRequest) => modelService.stream({
      requestId: request.requestId,
      messages: request.messages,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.tools === undefined ? {} : { tools: request.tools }),
      ...(request.webSearch === undefined ? {} : { webSearch: request.webSearch })
    })
  };
  const memoryRepository = new MemoryRepository(database, deletionLedger);
  const memoryService = new MemoryService(
    memoryRepository,
    new CoreInternalMemoryReadAuthorization()
  );
  const reflectionMemoryService = new MemoryService(
    memoryRepository,
    new CoreInternalMemoryReflectionAuthorization()
  );
  const memoryReflectionService = new MemoryReflectionService(
    new MemoryReflectionRepository(database), modelService, reflectionMemoryService
  );
  const growthReflectionRepository = new GrowthReflectionRepository(database);
  const growthReflectionService = new GrowthReflectionService(
    database, growthReflectionRepository, modelService, memoryRepository
  );
  const externalTools = new ExternalToolRegistry();
  externalTools.register(createWeatherTool());
  const searxngBaseUrl = process.env.CORE_SEARXNG_BASE_URL?.trim();
  const searchProvider = searxngBaseUrl ? new SearXNGSearchProvider(searxngBaseUrl, 2) : undefined;
  for (const researchTool of createResearchTools(searchProvider)) externalTools.register(researchTool);
  const cognitionService = new CognitionService(database, modelService, memoryService, externalTools, modelRequestAuditRepository, taskPlanRepository, memoryReflectionService);
  const deviceService = new DeviceService(database);
  const dialogueService = new DialogueService(database);
  const identityService = new IdentityService(database);
  const app = Fastify({
    logger: options.logger === false ? false : {
      redact: {
        paths: ["req.headers.cookie", "res.headers.set-cookie", "req.body.pairingCode", "req.body.password", "req.body.apiKey", "req.body.providerApiKey", "req.body.secret"],
        censor: "[REDACTED]"
      }
    },
    trustProxy: false,
    bodyLimit: 64 * 1024
  });

  app.decorate("modelProvider", modelProviderFacade);
  app.decorate("modelService", modelService);
  app.decorate("memoryService", memoryService);
  app.decorate("memoryReflectionService", memoryReflectionService);
  app.decorate("growthReflectionService", growthReflectionService);
  app.decorate("memoryRepository", memoryRepository);
  app.decorate("memoryDeletionLedger", deletionLedger);
  app.decorate("deviceService", deviceService);
  app.decorate("dialogueService", dialogueService);
  app.decorate("cognitionService", cognitionService);
  app.decorate("identityService", identityService);
  app.decorate("modelCredentialRepository", modelCredentialRepository);
  app.decorate("modelRuntimeSettings", modelRuntimeSettings);
  app.decorate("modelBudgets", modelBudgets);
  app.decorate("modelRoutingRepository", modelRoutingRepository);
  app.decorate("modelBudgetGuard", modelBudgetGuard);
  app.decorate("taskPlanRepository", taskPlanRepository);

  app.addHook("onClose", async () => {
    await memoryReflectionService.stop();
    modelCredentialRepository?.dispose();
    database.close();
  });

  const allowedOrigin = options.allowedOrigin ?? process.env.CORE_ALLOWED_ORIGIN;
  registerDeviceRoutes(app, { deviceService, allowedOrigin });
  registerDialogueRoutes(app, {
    devices: deviceService,
    dialogue: dialogueService,
    cognition: cognitionService,
    allowedOrigin,
    buildCommitSha: options.buildCommitSha ?? process.env.CORE_BUILD_COMMIT ?? "unknown"
  });
  registerMemoryRoutes(app, {
    devices: deviceService,
    repository: memoryRepository,
    allowedOrigin
  });
  registerAdminRoutes(app, { database, devices: deviceService, deletionLedger, identity: identityService, memories: memoryRepository, modelCredentials: modelCredentialRepository, modelRuntimeSettings, modelService, modelConfig, modelFetch: options.modelFetch, modelBudgets, modelBudgetGuard, modelRouting: modelRoutingRepository, taskPlans: taskPlanRepository, memoryReflection: memoryReflectionService });
  registerAdminGrowthReflectionRoutes(app, growthReflectionService);

  memoryReflectionService.start();
  growthReflectionService.start();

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
