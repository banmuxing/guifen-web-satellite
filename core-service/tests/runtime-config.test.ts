import assert from "node:assert/strict";
import test from "node:test";
import { createConfiguredModelProvider, loadModelRuntimeConfig } from "../src/model/runtime-config.js";
import { ModelProviderError } from "../src/model/model.error.js";

test("loads safe defaults without requiring an API key", () => {
  const config = loadModelRuntimeConfig({});
  assert.equal(config.deepseekApiKey, undefined);
  assert.equal(config.deepseekBaseUrl, "https://api.deepseek.com");
  assert.equal(config.deepseekModelId, "deepseek-flash");
  assert.equal(config.defaultTimeoutMs, 30_000);
  assert.equal(config.defaultMaxOutputTokens, 1024);
  assert.equal(config.defaultReasoning, "disabled");
});

test("trims secrets and loads explicit server-side model settings", () => {
  const config = loadModelRuntimeConfig({
    DEEPSEEK_API_KEY: "  server-secret  ",
    DEEPSEEK_MODEL: "deepseek-v4-pro",
    MODEL_DEFAULT_TIMEOUT_MS: "45000",
    MODEL_DEFAULT_MAX_OUTPUT_TOKENS: "2048",
    MODEL_DEFAULT_THINKING: "enabled",
    MODEL_DEFAULT_TEMPERATURE: "0.4"
  });
  assert.equal(config.deepseekApiKey, "server-secret");
  assert.equal(config.deepseekModelId, "deepseek-v4-pro");
  assert.equal(config.defaultTimeoutMs, 45_000);
  assert.equal(config.defaultMaxOutputTokens, 2048);
  assert.equal(config.defaultReasoning, "enabled");
  assert.equal(config.defaultTemperature, 0.4);
});

test("rejects invalid server configuration", async (t) => {
  const cases: Array<[string, Record<string, string>]> = [
    ["non-HTTPS base URL", { DEEPSEEK_BASE_URL: "http://example.com" }],
    ["invalid timeout", { MODEL_DEFAULT_TIMEOUT_MS: "0" }],
    ["excessive output budget", { MODEL_DEFAULT_MAX_OUTPUT_TOKENS: "999999" }],
    ["invalid thinking mode", { MODEL_DEFAULT_THINKING: "automatic" }],
    ["invalid temperature", { MODEL_DEFAULT_TEMPERATURE: "2.1" }]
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
