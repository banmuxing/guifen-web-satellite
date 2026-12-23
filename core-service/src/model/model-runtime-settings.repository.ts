import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export const MODEL_CATALOG = [
  {
    providerId: "deepseek", providerName: "DeepSeek", modelId: "deepseek-flash",
    displayName: "DeepSeek V4.1 Flash", contextWindow: 1_000_000, maxOutputTokens: 384_000,
    capabilities: ["chat", "reasoning", "streaming", "tool-calling", "vision"], status: "available", pricingStatus: "verified"
  },
  {
    providerId: "deepseek", providerName: "DeepSeek", modelId: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro", contextWindow: 1_000_000, maxOutputTokens: 384_000,
    capabilities: ["chat", "reasoning", "streaming", "tool-calling"], status: "available", pricingStatus: "verified"
  },
  {
    providerId: "openai", providerName: "OpenAI", modelId: "gpt-5.4-mini",
    displayName: "GPT-5.4 mini", contextWindow: 400_000, maxOutputTokens: 128_000,
    capabilities: ["chat", "reasoning", "streaming"], status: "available", pricingStatus: "not_configured"
  },
  {
    providerId: "gemini", providerName: "Google Gemini", modelId: "gemini-3.8-flash",
    displayName: "Gemini 3.8 Flash", contextWindow: 1_000_000, maxOutputTokens: 65_536,
    capabilities: ["chat", "reasoning", "streaming"], status: "available", pricingStatus: "not_configured"
  }
] as const;

export type SupportedProviderId = typeof MODEL_CATALOG[number]["providerId"];
export type SupportedModelId = typeof MODEL_CATALOG[number]["modelId"];

export interface ModelRuntimeSelection {
  readonly providerId: SupportedProviderId;
  readonly modelId: SupportedModelId;
  readonly updatedAt: string | null;
}

function findModel(modelId: string) {
  return MODEL_CATALOG.find(model => model.modelId === modelId);
}

export class ModelRuntimeSettingsRepository {
  constructor(private readonly database: CoreDatabase) {}

  getSelection(): ModelRuntimeSelection {
    const row = this.database.prepare(
      "SELECT provider_id, model_id, updated_at FROM model_runtime_settings WHERE singleton_id = 1"
    ).get() as { provider_id: string; model_id: string; updated_at: string } | undefined;
    if (!row) return { providerId: "deepseek", modelId: "deepseek-flash", updatedAt: null };
    const model = findModel(row.model_id);
    if (!model || model.providerId !== row.provider_id) {
      throw new Error("CORE_MODEL_RUNTIME_SETTINGS_INVALID");
    }
    return { providerId: model.providerId, modelId: model.modelId, updatedAt: row.updated_at };
  }

  setSelection(modelId: string, actorId: string): ModelRuntimeSelection {
    const model = findModel(modelId);
    if (!model) throw new Error("CORE_MODEL_UNSUPPORTED");
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(actorId)) throw new Error("CORE_MODEL_ACTOR_INVALID");
    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const previous = this.getSelection();
      this.database.prepare(`
        INSERT INTO model_runtime_settings (singleton_id, provider_id, model_id, updated_at, actor_id)
        VALUES (1, ?, ?, ?, ?)
        ON CONFLICT(singleton_id) DO UPDATE SET
          provider_id = excluded.provider_id,
          model_id = excluded.model_id,
          updated_at = excluded.updated_at,
          actor_id = excluded.actor_id
      `).run(model.providerId, model.modelId, now, actorId);
      this.database.prepare(`
        INSERT INTO model_runtime_setting_audits (
          id, previous_provider_id, previous_model_id,
          next_provider_id, next_model_id, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), previous.providerId, previous.modelId, model.providerId, model.modelId, actorId, now);
    });
    save.immediate();
    return this.getSelection();
  }
}
