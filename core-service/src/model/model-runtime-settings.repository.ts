import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export const MODEL_CATALOG = [
  {
    providerId: "deepseek",
    providerName: "DeepSeek",
    modelId: "deepseek-flash",
    displayName: "DeepSeek V4.1 Flash",
    contextWindow: 1_000_000,
    maxOutputTokens: 384_000,
    capabilities: ["chat", "reasoning", "streaming", "vision", "tool-calling"],
    status: "available"
  },
  {
    providerId: "deepseek",
    providerName: "DeepSeek",
    modelId: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro",
    contextWindow: 1_000_000,
    maxOutputTokens: 384_000,
    capabilities: ["chat", "reasoning", "streaming", "tool-calling"],
    status: "available"
  }
] as const;

export type SupportedModelId = typeof MODEL_CATALOG[number]["modelId"];

export interface ModelRuntimeSelection {
  readonly providerId: "deepseek";
  readonly modelId: SupportedModelId;
  readonly updatedAt: string | null;
}

function isSupportedModel(value: string): value is SupportedModelId {
  return MODEL_CATALOG.some(model => model.modelId === value);
}

export class ModelRuntimeSettingsRepository {
  constructor(private readonly database: CoreDatabase) {}

  getSelection(): ModelRuntimeSelection {
    const row = this.database.prepare(
      "SELECT provider_id, model_id, updated_at FROM model_runtime_settings WHERE singleton_id = 1"
    ).get() as { provider_id: "deepseek"; model_id: string; updated_at: string } | undefined;
    if (!row) return { providerId: "deepseek", modelId: "deepseek-flash", updatedAt: null };
    if (row.provider_id !== "deepseek" || !isSupportedModel(row.model_id)) {
      throw new Error("CORE_MODEL_RUNTIME_SETTINGS_INVALID");
    }
    return { providerId: row.provider_id, modelId: row.model_id, updatedAt: row.updated_at };
  }

  setSelection(modelId: string, actorId: string): ModelRuntimeSelection {
    if (!isSupportedModel(modelId)) throw new Error("CORE_MODEL_UNSUPPORTED");
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(actorId)) throw new Error("CORE_MODEL_ACTOR_INVALID");
    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const previous = this.getSelection();
      this.database.prepare(`
        INSERT INTO model_runtime_settings (singleton_id, provider_id, model_id, updated_at, actor_id)
        VALUES (1, 'deepseek', ?, ?, ?)
        ON CONFLICT(singleton_id) DO UPDATE SET
          provider_id = excluded.provider_id,
          model_id = excluded.model_id,
          updated_at = excluded.updated_at,
          actor_id = excluded.actor_id
      `).run(modelId, now, actorId);
      this.database.prepare(`
        INSERT INTO model_runtime_setting_audits (
          id, previous_provider_id, previous_model_id,
          next_provider_id, next_model_id, actor_id, created_at
        ) VALUES (?, ?, ?, 'deepseek', ?, ?, ?)
      `).run(randomUUID(), previous.providerId, previous.modelId, modelId, actorId, now);
    });
    save.immediate();
    return this.getSelection();
  }
}
