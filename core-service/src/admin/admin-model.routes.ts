import type { FastifyInstance } from "fastify";
import type { ModelCredentialRepository } from "../model/model-credential.repository.js";
import type { ModelService } from "../model/model.service.js";
import { MODEL_CATALOG, ModelRuntimeSettingsRepository } from "../model/model-runtime-settings.repository.js";
import { createConfiguredModelProvider, type ModelRuntimeConfig } from "../model/runtime-config.js";
import type { FetchLike } from "../model/deepseek.adapter.js";

const DELETE_CONFIRMATION = "DELETE PROVIDER KEY";

export function registerAdminModelRoutes(
  app: FastifyInstance,
  options: {
    credentials: ModelCredentialRepository;
    settings: ModelRuntimeSettingsRepository;
    modelService: ModelService;
    modelConfig: ModelRuntimeConfig;
    modelFetch?: FetchLike;
  }
): void {
  const { credentials, settings, modelService, modelConfig, modelFetch } = options;

  app.get("/admin/api/model/providers", async () => ({
    masterKeyAvailable: credentials.masterKeyAvailable,
    providers: credentials.listProviderStatuses()
  }));

  app.get("/admin/api/model/catalog", async () => ({
    models: MODEL_CATALOG,
    selection: settings.getSelection()
  }));

  app.put<{
    Body: { modelId?: string };
  }>("/admin/api/model/selection", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["modelId"],
        properties: { modelId: { type: "string", minLength: 1, maxLength: 128 } }
      }
    }
  }, async (request, reply) => {
    try {
      const selection = settings.setSelection(request.body.modelId!, "lan-admin");
      modelService.setSelectedModelId(selection.modelId);
      return reply.send({ selection });
    } catch (error) {
      if (error instanceof Error && error.message === "CORE_MODEL_UNSUPPORTED") {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }
  });

  app.put<{
    Params: { providerId: string };
    Body: { apiKey?: string };
  }>("/admin/api/model/providers/:providerId/credential", {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: ["providerId"],
        properties: { providerId: { type: "string", minLength: 1, maxLength: 64 } }
      },
      body: {
        type: "object",
        additionalProperties: false,
        required: ["apiKey"],
        properties: { apiKey: { type: "string", minLength: 1, maxLength: 4096 } }
      }
    }
  }, async (request, reply) => {
    if (!credentials.masterKeyAvailable) {
      return reply.code(503).send({ error: "CORE_CREDENTIAL_MASTER_KEY_UNAVAILABLE" });
    }
    try {
      const provider = credentials.saveProviderSecret(
        request.params.providerId,
        request.body.apiKey!,
        "lan-admin"
      );
      const savedKey = credentials.getProviderSecret(request.params.providerId);
      if (!savedKey) throw new Error("CORE_PROVIDER_SECRET_UNAVAILABLE");
      modelService.setProvider(createConfiguredModelProvider({ ...modelConfig, deepseekApiKey: savedKey }, modelFetch));
      return reply.send({ provider });
    } catch (error) {
      if (error instanceof Error && error.message === "CORE_MODEL_PROVIDER_UNSUPPORTED") {
        return reply.code(404).send({ error: error.message });
      }
      if (error instanceof Error && error.message === "CORE_PROVIDER_SECRET_INVALID") {
        return reply.code(400).send({ error: error.message });
      }
      if (error instanceof Error && error.message === "CORE_CREDENTIAL_MASTER_KEY_UNAVAILABLE") {
        return reply.code(503).send({ error: error.message });
      }
      throw error;
    }
  });

  app.delete<{
    Params: { providerId: string };
    Body: { confirmation?: string };
  }>("/admin/api/model/providers/:providerId/credential", {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: ["providerId"],
        properties: { providerId: { type: "string", minLength: 1, maxLength: 64 } }
      },
      body: {
        type: "object",
        additionalProperties: false,
        required: ["confirmation"],
        properties: { confirmation: { type: "string", minLength: 1, maxLength: 64 } }
      }
    }
  }, async (request, reply) => {
    if (request.body.confirmation !== DELETE_CONFIRMATION) {
      return reply.code(400).send({ error: "CORE_MODEL_CREDENTIAL_DELETE_CONFIRMATION_REQUIRED" });
    }
    try {
      const deleted = credentials.deleteProviderSecret(request.params.providerId, "lan-admin");
      if (!deleted) return reply.code(404).send({ error: "CORE_MODEL_CREDENTIAL_NOT_FOUND" });
      modelService.setProvider(createConfiguredModelProvider(modelConfig, modelFetch));
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof Error && error.message === "CORE_MODEL_PROVIDER_UNSUPPORTED") {
        return reply.code(404).send({ error: error.message });
      }
      throw error;
    }
  });
}
