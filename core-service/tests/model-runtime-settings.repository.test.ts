import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { ModelRuntimeSettingsRepository } from "../src/model/model-runtime-settings.repository.js";

test("model runtime selection defaults safely and persists only allowlisted models", () => {
  const database = openDatabase(":memory:");
  try {
    const settings = new ModelRuntimeSettingsRepository(database);
    assert.deepEqual(settings.getSelection(), {
      providerId: "deepseek",
      modelId: "deepseek-flash",
      updatedAt: null
    });

    const selected = settings.setSelection("deepseek-v4-pro", "lan-admin");
    assert.equal(selected.providerId, "deepseek");
    assert.equal(selected.modelId, "deepseek-v4-pro");
    assert.ok(selected.updatedAt);

    const openai = settings.setSelection("gpt-5.4-mini", "lan-admin");
    assert.equal(openai.providerId, "openai");
    assert.equal(openai.modelId, "gpt-5.4-mini");
    const gemini = settings.setSelection("gemini-2.5-flash", "lan-admin");
    assert.equal(gemini.providerId, "gemini");
    assert.equal(gemini.modelId, "gemini-2.5-flash");

    assert.throws(
      () => settings.setSelection("https://attacker.example/model", "lan-admin"),
      (error: unknown) => error instanceof Error && error.message === "CORE_MODEL_UNSUPPORTED"
    );

    const audits = database.prepare(
      "SELECT previous_model_id, next_model_id, actor_id FROM model_runtime_setting_audits"
    ).all() as Array<{ previous_model_id: string; next_model_id: string; actor_id: string }>;
    assert.equal(audits.length, 3);
    assert.equal(audits[0]?.previous_model_id, "deepseek-flash");
    assert.equal(audits[0]?.next_model_id, "deepseek-v4-pro");
    assert.equal(audits[0]?.actor_id, "lan-admin");
  } finally {
    database.close();
  }
});
