import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { buildApp } from "../src/app.js";
import type { ModelService } from "../src/model/model.service.js";

const directories: string[] = [];
const origin = "http://127.0.0.1:8788";
const password = "local-only-admin-password";

function setup(modelFetch?: typeof fetch) {
  const directory = mkdtempSync(join(tmpdir(), "guifen-model-selection-"));
  directories.push(directory);
  const app = buildApp({ databasePath: join(directory, "core.sqlite"), logger: false, credentialMasterKey: new Uint8Array(32).fill(7), ...(modelFetch === undefined ? {} : { modelFetch }) });
  return {
    app,
    modelService: (app as unknown as { modelService: ModelService }).modelService,
    credentials: (app as unknown as { modelCredentialRepository: { saveProviderSecret(providerId: string, secret: string, actor: string): unknown } }).modelCredentialRepository
  };
}

function headers(extra: Record<string, string> = {}) {
  return { host: "127.0.0.1:8788", origin, ...extra };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test("model catalog is protected and selection updates the actual runtime service", async () => {
  const state = setup();
  try {
    const unauthorized = await state.app.inject({
      method: "GET", url: "/admin/api/model/catalog",
      headers: headers(), remoteAddress: "127.0.0.1"
    });
    assert.equal(unauthorized.statusCode, 401);

    const session = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: headers(), remoteAddress: "127.0.0.1", payload: { password }
    });
    assert.equal(session.statusCode, 200);
    const cookie = (session.headers["set-cookie"] as string).split(";")[0]!;

    const catalog = await state.app.inject({
      method: "GET", url: "/admin/api/model/catalog",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(catalog.statusCode, 200);
    assert.deepEqual(catalog.json().selection.modelId, "deepseek-flash");
    assert.deepEqual(
      catalog.json().models.map((model: { modelId: string }) => model.modelId),
      ["deepseek-flash", "deepseek-v4-pro", "gpt-5.4-mini", "gemini-3.8-flash", "qwen3.5:9b-q4_K_M"]
    );
    const flash = catalog.json().models.find((model: { modelId: string }) => model.modelId === "deepseek-flash");
    const pro = catalog.json().models.find((model: { modelId: string }) => model.modelId === "deepseek-v4-pro");
    const openaiModel = catalog.json().models.find((model: { modelId: string }) => model.modelId === "gpt-5.4-mini");
    assert.ok(flash.capabilities.includes("tool-calling") && flash.capabilities.includes("vision"));
    assert.ok(pro.capabilities.includes("tool-calling") && !pro.capabilities.includes("vision"));
    assert.ok(!openaiModel.capabilities.includes("tool-calling"));

    const invalid = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "unregistered-model" }
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(state.modelService.selectedModelId, "deepseek-flash");

    const updated = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "deepseek-v4-pro" }
    });
    assert.equal(updated.statusCode, 200);
    assert.equal(updated.json().selection.modelId, "deepseek-v4-pro");
    assert.equal(state.modelService.selectedModelId, "deepseek-v4-pro");

    const missingOpenAIKey = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "gpt-5.4-mini" }
    });
    assert.equal(missingOpenAIKey.statusCode, 409);
    assert.equal(state.modelService.providerId, "deepseek");
    state.credentials.saveProviderSecret("openai", "test-openai-key", "test");
    state.credentials.saveProviderSecret("gemini", "test-gemini-key", "test");

    const openai = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "gpt-5.4-mini" }
    });
    assert.equal(openai.statusCode, 200);
    assert.equal(openai.json().selection.providerId, "openai");
    assert.equal(state.modelService.providerId, "openai");
    assert.equal(state.modelService.selectedModelId, "gpt-5.4-mini");

    const gemini = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "gemini-3.8-flash" }
    });
    assert.equal(gemini.statusCode, 200);
    assert.equal(gemini.json().selection.providerId, "gemini");
    assert.equal(state.modelService.providerId, "gemini");

    const deleteActiveKey = await state.app.inject({
      method: "DELETE", url: "/admin/api/model/providers/gemini/credential",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { confirmation: "DELETE PROVIDER KEY" }
    });
    assert.equal(deleteActiveKey.statusCode, 409);
    assert.equal(state.modelService.providerId, "gemini");
  } finally {
    await state.app.close();
  }
});

test("automatic model routing is protected, explicit and disabled by default", async () => {
  const state = setup();
  try {
    const session = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: headers(), remoteAddress: "127.0.0.1", payload: { password }
    });
    assert.equal(session.statusCode, 200);
    const cookie = (session.headers["set-cookie"] as string).split(";")[0]!;

    const initial = await state.app.inject({
      method: "GET", url: "/admin/api/model/routing",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(initial.statusCode, 200);
    assert.equal(initial.json().settings.enabled, false);

    const missingConfirmation = await state.app.inject({
      method: "PUT", url: "/admin/api/model/routing",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { enabled: true }
    });
    assert.equal(missingConfirmation.statusCode, 400);
    assert.equal(missingConfirmation.json().error, "CORE_MODEL_ROUTING_CONFIRMATION_REQUIRED");

    const enabled = await state.app.inject({
      method: "PUT", url: "/admin/api/model/routing",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { enabled: true, confirmation: "ENABLE AUTOMATIC MODEL ROUTING" }
    });
    assert.equal(enabled.statusCode, 200);
    assert.equal(enabled.json().settings.enabled, true);

    const disabled = await state.app.inject({
      method: "PUT", url: "/admin/api/model/routing",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { enabled: false }
    });
    assert.equal(disabled.statusCode, 200);
    assert.equal(disabled.json().settings.enabled, false);
  } finally {
    await state.app.close();
  }
});


test("Ollama can be selected without an API key after Core verifies the installed local model", async () => {
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/version")) return new Response(JSON.stringify({ version: "0.40.26" }), { status: 200 });
    if (url.endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "qwen3.5:9b-q4_K_M" }] }), { status: 200 });
    return new Response(JSON.stringify({
      model: "qwen3.5:9b-q4_K_M",
      choices: [{ message: { content: "本地模型已经通过 Core 响应。" }, finish_reason: "stop" }]
    }), { status: 200 });
  }) as typeof fetch;
  const state = setup(fetcher);
  try {
    const session = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: headers(), remoteAddress: "127.0.0.1", payload: { password }
    });
    assert.equal(session.statusCode, 200);
    const cookie = (session.headers["set-cookie"] as string).split(";")[0]!;
    const selected = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "qwen3.5:9b-q4_K_M" }
    });
    assert.equal(selected.statusCode, 200);
    assert.equal(selected.json().selection.providerId, "ollama");
    assert.equal(state.modelService.providerId, "ollama");
    const response = await state.modelService.generate({
      requestId: "ollama-admin-selection-smoke",
      messages: [{ role: "user", content: "你好" }]
    });
    assert.equal(response.provider, "ollama");
    assert.equal(response.text, "本地模型已经通过 Core 响应。");
  } finally {
    await state.app.close();
  }
});

test("Ollama selection fails closed when the local service or requested model is unavailable", async () => {
  const fetcher = (async () => new Response("unavailable", { status: 503 })) as typeof fetch;
  const state = setup(fetcher);
  try {
    const session = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: headers(), remoteAddress: "127.0.0.1", payload: { password }
    });
    const cookie = (session.headers["set-cookie"] as string).split(";")[0]!;
    const selected = await state.app.inject({
      method: "PUT", url: "/admin/api/model/selection",
      headers: headers({ cookie }), remoteAddress: "127.0.0.1",
      payload: { modelId: "qwen3.5:9b-q4_K_M" }
    });
    assert.equal(selected.statusCode, 503);
    assert.equal(selected.json().error, "CORE_OLLAMA_UNAVAILABLE");
    assert.equal(state.modelService.providerId, "deepseek");
  } finally {
    await state.app.close();
  }
});
