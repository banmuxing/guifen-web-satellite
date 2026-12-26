import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createConfiguredModelProvider, loadModelRuntimeConfig } from "../src/model/runtime-config.js";
import { ModelProviderError } from "../src/model/model.error.js";

test("loads safe defaults without requiring an API key", () => {
  const config = loadModelRuntimeConfig({});
  assert.equal(config.deepseekApiKey, undefined);
  assert.equal(config.deepseekBaseUrl, "https://api.deepseek.com");
  assert.equal(config.deepseekModelId, "deepseek-flash");
  assert.equal(config.ollamaBaseUrl, "http://192.168.0.232:11434/v1");
  assert.equal(config.ollamaContextWindowTokens, 4_096);
  assert.equal(config.ollamaContextSafetyMarginTokens, 384);
  assert.equal(config.ollamaMaxInputTokens, 12_288);
  assert.equal(config.defaultTimeoutMs, 30_000);
  assert.equal(config.reasoningTimeoutMs, 120_000);
  assert.equal(config.researchTimeoutMs, 180_000);
  assert.equal(config.defaultMaxOutputTokens, 1024);
  assert.equal(config.defaultReasoning, "disabled");
});

test("trims secrets and loads explicit server-side model settings", () => {
  const config = loadModelRuntimeConfig({
    DEEPSEEK_API_KEY: "  server-secret  ",
    DEEPSEEK_MODEL: "deepseek-v4-pro",
    MODEL_DEFAULT_TIMEOUT_MS: "45000",
    MODEL_REASONING_TIMEOUT_MS: "150000",
    MODEL_RESEARCH_TIMEOUT_MS: "240000",
    MODEL_DEFAULT_MAX_OUTPUT_TOKENS: "2048",
    MODEL_DEFAULT_THINKING: "enabled",
    MODEL_DEFAULT_TEMPERATURE: "0.4",
    OLLAMA_CONTEXT_WINDOW_TOKENS: "16384",
    OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS: "512",
    OLLAMA_MAX_INPUT_TOKENS: "12288"
  });
  assert.equal(config.deepseekApiKey, "server-secret");
  assert.equal(config.deepseekModelId, "deepseek-v4-pro");
  assert.equal(config.defaultTimeoutMs, 45_000);
  assert.equal(config.reasoningTimeoutMs, 150_000);
  assert.equal(config.researchTimeoutMs, 240_000);
  assert.equal(config.defaultMaxOutputTokens, 2048);
  assert.equal(config.defaultReasoning, "enabled");
  assert.equal(config.defaultTemperature, 0.4);
  assert.equal(config.ollamaContextWindowTokens, 16_384);
  assert.equal(config.ollamaContextSafetyMarginTokens, 512);
  assert.equal(config.ollamaMaxInputTokens, 12_288);
});

test("rejects invalid server configuration", async (t) => {
  const cases: Array<[string, Record<string, string>]> = [
    ["non-HTTPS base URL", { DEEPSEEK_BASE_URL: "http://example.com" }],
    ["unapproved Ollama host", { OLLAMA_BASE_URL: "http://127.0.0.1:11434/v1" }],
    ["unapproved Ollama port", { OLLAMA_BASE_URL: "http://192.168.0.232:9999/v1" }],
    ["Ollama URL with credentials", { OLLAMA_BASE_URL: "http://user:pass@192.168.0.232:11434/v1" }],
    ["invalid timeout", { MODEL_DEFAULT_TIMEOUT_MS: "0" }],
    ["reasoning timeout below minimum", { MODEL_REASONING_TIMEOUT_MS: "9999" }],
    ["reasoning timeout above maximum", { MODEL_REASONING_TIMEOUT_MS: "600001" }],
    ["research timeout below minimum", { MODEL_RESEARCH_TIMEOUT_MS: "9999" }],
    ["research timeout above maximum", { MODEL_RESEARCH_TIMEOUT_MS: "600001" }],
    ["excessive output budget", { MODEL_DEFAULT_MAX_OUTPUT_TOKENS: "999999" }],
    ["invalid thinking mode", { MODEL_DEFAULT_THINKING: "automatic" }],
    ["invalid temperature", { MODEL_DEFAULT_TEMPERATURE: "2.1" }],
    ["Ollama context window below minimum", { OLLAMA_CONTEXT_WINDOW_TOKENS: "512" }],
    ["Ollama context window above maximum", { OLLAMA_CONTEXT_WINDOW_TOKENS: "262145" }],
    ["Ollama safety margin must be smaller than window", { OLLAMA_CONTEXT_WINDOW_TOKENS: "4096", OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS: "4096" }],
    ["Ollama input ceiling below minimum", { OLLAMA_MAX_INPUT_TOKENS: "512" }]
  ];
  for (const [label, env] of cases) {
    await t.test(label, () => {
      assert.throws(
        () => loadModelRuntimeConfig(env),
        (error: unknown) => error instanceof ModelProviderError && error.kind === "configuration_error"
      );
    });
  }
});

test("rejects URL credentials and query parameters", () => {
  assert.throws(
    () => loadModelRuntimeConfig({ DEEPSEEK_BASE_URL: "https://user:pass@example.com/?token=x" }),
    /DEEPSEEK_BASE_URL/
  );
});

test("configured provider construction does not perform a network request", () => {
  let called = false;
  const config = loadModelRuntimeConfig({});
  const provider = createConfiguredModelProvider(config, async () => {
    called = true;
    throw new Error("should not be called during construction");
  });
  assert.equal(provider.providerId, "deepseek");
  assert.equal(called, false);
});

test("loads the API key from an absolute secret file path", () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-core-secret-"));
  const secretPath = join(directory, "deepseek_api_key");
  try {
    writeFileSync(secretPath, "  file-secret-value  ", { mode: 0o600 });
    const config = loadModelRuntimeConfig({ DEEPSEEK_API_KEY_FILE: secretPath });
    assert.equal(config.deepseekApiKey, "file-secret-value");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects ambiguous, relative, missing, and oversized API key files", async (t) => {
  await t.test("both key sources configured", () => {
    assert.throws(
      () => loadModelRuntimeConfig({ DEEPSEEK_API_KEY: "one", DEEPSEEK_API_KEY_FILE: "/run/secrets/key" }),
      /Configure only one/
    );
  });
  await t.test("relative secret path", () => {
    assert.throws(
      () => loadModelRuntimeConfig({ DEEPSEEK_API_KEY_FILE: "secrets/key" }),
      /absolute path/
    );
  });
  await t.test("missing secret file", () => {
    assert.throws(
      () => loadModelRuntimeConfig({ DEEPSEEK_API_KEY_FILE: "/definitely/not/a/secret/file" }),
      /could not be read safely/
    );
  });
  await t.test("oversized secret file", () => {
    const directory = mkdtempSync(join(tmpdir(), "guifen-core-secret-large-"));
    const secretPath = join(directory, "key");
    try {
      writeFileSync(secretPath, "x".repeat(4097), { mode: 0o600 });
      assert.throws(
        () => loadModelRuntimeConfig({ DEEPSEEK_API_KEY_FILE: secretPath }),
        /could not be read safely/
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
