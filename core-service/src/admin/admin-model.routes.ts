import type { FastifyInstance } from "fastify";
import type { ModelCredentialRepository } from "../model/model-credential.repository.js";
import type { ModelService } from "../model/model.service.js";
import { MODEL_CATALOG, ModelRuntimeSettingsRepository } from "../model/model-runtime-settings.repository.js";
import { evaluateModelCandidates, MODEL_CATALOG_VERSION, MODEL_PRICE_CATALOG, MODEL_PRICE_CATALOG_VERSION } from "../model/model-catalog.js";
import type { ModelCoreCapability } from "../model/model-catalog.js";
import { createConfiguredModelProvider, type ModelRuntimeConfig } from "../model/runtime-config.js";
import type { FetchLike } from "../model/deepseek.adapter.js";
import type { ModelBudgetRepository } from "../model/model-budget.repository.js";
import type { ModelBudgetGuard } from "../model/model-budget.guard.js";
import type { ModelRoutingRepository } from "../model/model-routing.repository.js";
import { MODEL_ROUTING_POLICY_VERSION } from "../model/model-routing.js";

const DELETE_CONFIRMATION = "DELETE PROVIDER KEY";

export function registerAdminModelRoutes(
  app: FastifyInstance,
  options: {
    credentials: ModelCredentialRepository;
    settings: ModelRuntimeSettingsRepository;
    modelService: ModelService;
    modelConfig: ModelRuntimeConfig;
    modelFetch?: FetchLike;
    budgets: ModelBudgetRepository;
    budgetGuard: ModelBudgetGuard;
    routing: ModelRoutingRepository;
  }
): void {
  const { credentials, settings, modelService, modelConfig, modelFetch, budgets, budgetGuard, routing } = options;

  app.get("/admin/api/model/providers", async () => ({
    masterKeyAvailable: credentials.masterKeyAvailable,
    providers: credentials.listProviderStatuses()
  }));

  app.get("/admin/api/model/catalog", async () => ({
    catalogVersion: MODEL_CATALOG_VERSION,
    priceCatalogVersion: MODEL_PRICE_CATALOG_VERSION,
    models: MODEL_CATALOG,
    prices: MODEL_PRICE_CATALOG,
    selection: settings.getSelection()
  }));

  app.post<{
    Body: {
      requiredCapabilities: ModelCoreCapability[];
      inputTokens: number;
      maxOutputTokens: number;
      budgetCurrency: "USD" | "CNY";
      budgetRemainingMicros: number;
    };
  }>("/admin/api/model/catalog/candidates", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["requiredCapabilities", "inputTokens", "maxOutputTokens", "budgetCurrency", "budgetRemainingMicros"],
        properties: {
          requiredCapabilities: {
            type: "array",
            maxItems: 5,
            uniqueItems: true,
            items: { type: "string", enum: ["text", "reasoning", "streaming", "function_calling", "native_web_search"] }
          },
          inputTokens: { type: "integer", minimum: 0, maximum: 2_000_000 },
          maxOutputTokens: { type: "integer", minimum: 1, maximum: 500_000 },
          budgetCurrency: { type: "string", enum: ["USD", "CNY"] },
          budgetRemainingMicros: { type: "integer", minimum: 0, maximum: 9_000_000_000_000_000 }
        }
      }
    }
  }, async request => {
    const configuredProviderIds = credentials.listProviderStatuses()
      .filter(status => status.configured && status.credentialAccessible)
      .map(status => status.providerId);
    if (modelConfig.deepseekApiKey?.trim() && !configuredProviderIds.includes("deepseek")) {
      configuredProviderIds.push("deepseek");
    }
    return {
      catalogVersion: MODEL_CATALOG_VERSION,
      priceCatalogVersion: MODEL_PRICE_CATALOG_VERSION,
      previewOnly: true,
      estimateCurrency: "USD",
      estimateMethod: "upper_bound_standard_token_cost_without_cache_discount",
      candidates: evaluateModelCandidates({
        now: new Date(),
        configuredProviderIds,
        requiredCapabilities: request.body.requiredCapabilities,
        inputTokens: request.body.inputTokens,
        maxOutputTokens: request.body.maxOutputTokens,
        budgetCurrency: request.body.budgetCurrency,
        budgetRemainingMicros: request.body.budgetRemainingMicros
      }),
      limitations: [
        "preview_does_not_dispatch_requests_or_change_routing",
        "budget_is_a_caller_supplied_preview_value_not_the_saved_core_budget",
        "only_standard_model_token_rates_are_estimated; tool_and_non_token_fees_are_excluded"
      ]
    };
  });

  app.get("/admin/api/model/routing", async () => ({
    policyVersion: MODEL_ROUTING_POLICY_VERSION,
    settings: routing.getSettings(),
    supportedAutomaticRouting: {
      providerId: "deepseek",
      modelIds: ["deepseek-flash", "deepseek-v4-pro"],
      constraints: ["native_web_search_remains_on_selected_model", "other_providers_remain_on_selected_model"]
    }
  }));

  app.get("/admin/api/model/routing/decisions", async () => ({
    decisions: routing.listDecisions(50)
  }));

  app.put<{ Body: { enabled: boolean; confirmation?: string } }>("/admin/api/model/routing", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["enabled"],
        properties: {
          enabled: { type: "boolean" },
          confirmation: { type: "string", maxLength: 64 }
        }
      }
    }
  }, async (request, reply) => {
    if (request.body.enabled && request.body.confirmation !== "ENABLE AUTOMATIC MODEL ROUTING") {
      return reply.code(400).send({ error: "CORE_MODEL_ROUTING_CONFIRMATION_REQUIRED" });
    }
    return reply.send({
      policyVersion: MODEL_ROUTING_POLICY_VERSION,
      settings: routing.setEnabled(request.body.enabled, "lan-admin")
    });
  });

  app.get("/admin/api/model/budget", async () => {
    const budgetSettings = budgets.getSettings();
    return { settings: budgetSettings, usage: budgetGuard.getUsage(budgetSettings) };
  });

  app.put<{
    Body: {
      dailyLimitCny: string | null;
      monthlyLimitCny: string | null;
      hardLimitEnabled: boolean;
      confirmation?: string;
    };
  }>("/admin/api/model/budget", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["dailyLimitCny", "monthlyLimitCny", "hardLimitEnabled"],
        properties: {
          dailyLimitCny: { anyOf: [{ type: "string", pattern: "^(?:0|[1-9][0-9]{0,9})(?:\\.[0-9]{1,6})?$" }, { type: "null" }] },
          monthlyLimitCny: { anyOf: [{ type: "string", pattern: "^(?:0|[1-9][0-9]{0,9})(?:\\.[0-9]{1,6})?$" }, { type: "null" }] },
          hardLimitEnabled: { type: "boolean" },
          confirmation: { type: "string", maxLength: 64 }
        }
      }
    }
  }, async (request, reply) => {
    if (request.body.hardLimitEnabled && request.body.confirmation !== "ENABLE HARD MODEL BUDGET") {
      return reply.code(400).send({ error: "CORE_MODEL_BUDGET_HARD_LIMIT_CONFIRMATION_REQUIRED" });
    }
    const toMicros = (value: string | null): number | null => {
      if (value === null) return null;
      const [whole = "0", fraction = ""] = value.split(".");
      const micros = BigInt(whole) * 1_000_000n + BigInt((fraction + "000000").slice(0, 6));
      if (micros > 9_000_000_000_000n) throw new Error("CORE_MODEL_BUDGET_SETTINGS_INVALID");
      return Number(micros);
    };
    try {
      const settings = budgets.setSettings({
        dailyLimitMicros: toMicros(request.body.dailyLimitCny),
        monthlyLimitMicros: toMicros(request.body.monthlyLimitCny),
        hardLimitEnabled: request.body.hardLimitEnabled
      }, "lan-admin");
      return reply.send({ settings, usage: budgetGuard.getUsage(settings) });
    } catch (error) {
      if (error instanceof Error && error.message === "CORE_MODEL_BUDGET_SETTINGS_INVALID") {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post("/admin/api/model/providers/deepseek/balance/refresh", async (_request, reply) => {
    const vaultKey = credentials.masterKeyAvailable
      ? credentials.getProviderSecret("deepseek")
      : null;
    const apiKey = vaultKey ?? modelConfig.deepseekApiKey;
    if (!apiKey) {
      return reply.code(409).send({ error: "CORE_PROVIDER_CREDENTIAL_REQUIRED" });
    }

    const timeoutSignal = AbortSignal.timeout(10_000);
    let upstream: Response;
    try {
      const fetcher = modelFetch ?? fetch;
      upstream = await fetcher("https://api.deepseek.com/user/balance", {
        method: "GET",
        headers: { authorization: "Bearer " + apiKey, accept: "application/json" },
        signal: timeoutSignal
      });
    } catch {
      return reply.code(502).send({ error: "CORE_PROVIDER_BALANCE_REQUEST_FAILED" });
    }

    if (!upstream.ok) {
      const reason = upstream.status === 401 || upstream.status === 403
        ? "authentication_failed"
        : upstream.status === 429
          ? "rate_limited"
          : upstream.status >= 500
            ? "provider_unavailable"
            : "request_rejected";
      return reply.code(502).send({ error: "CORE_PROVIDER_BALANCE_UNAVAILABLE", reason });
    }

    let payload: unknown;
    try {
      payload = await upstream.json();
    } catch {
      return reply.code(502).send({ error: timeoutSignal.aborted ? "CORE_PROVIDER_BALANCE_REQUEST_FAILED" : "CORE_PROVIDER_BALANCE_RESPONSE_INVALID" });
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return reply.code(502).send({ error: "CORE_PROVIDER_BALANCE_RESPONSE_INVALID" });
    }
    const data = payload as { is_available?: unknown; balance_infos?: unknown };
    if (typeof data.is_available !== "boolean" || !Array.isArray(data.balance_infos) ||
        data.balance_infos.length < 1 || data.balance_infos.length > 4) {
      return reply.code(502).send({ error: "CORE_PROVIDER_BALANCE_RESPONSE_INVALID" });
    }

    const balances = [];
    for (const item of data.balance_infos) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return reply.code(502).send({ error: "CORE_PROVIDER_BALANCE_RESPONSE_INVALID" });
      }
      const entry = item as Record<string, unknown>;
      const validAmount = (value: unknown): value is string =>
        typeof value === "string" && /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,8})?$/.test(value);
      if ((entry.currency !== "CNY" && entry.currency !== "USD") ||
          !validAmount(entry.total_balance) ||
          !validAmount(entry.granted_balance) ||
          !validAmount(entry.topped_up_balance)) {
        return reply.code(502).send({ error: "CORE_PROVIDER_BALANCE_RESPONSE_INVALID" });
      }
      balances.push({
        currency: entry.currency,
        totalBalance: entry.total_balance,
        grantedBalance: entry.granted_balance,
        toppedUpBalance: entry.topped_up_balance
      });
    }

    return reply.send({
      providerId: "deepseek",
      isAvailable: data.is_available,
      balances,
      source: "DeepSeek 官方 /user/balance API",
      checkedAt: new Date().toISOString()
    });
  });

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
      const candidate = MODEL_CATALOG.find(model => model.modelId === request.body.modelId);
      if (!candidate) return reply.code(400).send({ error: "CORE_MODEL_UNSUPPORTED" });
      const savedKey = credentials.masterKeyAvailable ? credentials.getProviderSecret(candidate.providerId) : null;
      const fallbackKey = candidate.providerId === "deepseek" ? modelConfig.deepseekApiKey : undefined;
      if (candidate.providerId !== "deepseek" && !savedKey) {
        return reply.code(409).send({ error: "CORE_PROVIDER_CREDENTIAL_REQUIRED" });
      }
      const selection = settings.setSelection(candidate.modelId, "lan-admin");
      modelService.setProvider(createConfiguredModelProvider(
        modelConfig, modelFetch, selection.providerId, selection.modelId, savedKey ?? fallbackKey
      ));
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
      const active = settings.getSelection();
      if (active.providerId === request.params.providerId) {
        modelService.setProvider(createConfiguredModelProvider(
          modelConfig, modelFetch, active.providerId, active.modelId, savedKey
        ));
      }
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
      const active = settings.getSelection();
      const isActiveProvider = active.providerId === request.params.providerId;
      const fallbackKey = isActiveProvider && active.providerId === "deepseek"
        ? modelConfig.deepseekApiKey
        : undefined;
      if (isActiveProvider && !fallbackKey) {
        return reply.code(409).send({ error: "CORE_ACTIVE_PROVIDER_CREDENTIAL_REQUIRED" });
      }
      const deleted = credentials.deleteProviderSecret(request.params.providerId, "lan-admin");
      if (!deleted) return reply.code(404).send({ error: "CORE_MODEL_CREDENTIAL_NOT_FOUND" });
      if (isActiveProvider) {
        modelService.setProvider(createConfiguredModelProvider(
          modelConfig, modelFetch, active.providerId, active.modelId, fallbackKey
        ));
      }
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof Error && error.message === "CORE_MODEL_PROVIDER_UNSUPPORTED") {
        return reply.code(404).send({ error: error.message });
      }
      throw error;
    }
  });
}
