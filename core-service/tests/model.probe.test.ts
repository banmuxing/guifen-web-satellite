import assert from "node:assert/strict";
import test from "node:test";
import { executeModelProbe, formatModelProbeResult } from "../src/model/model.probe.js";
import type { ModelRuntimeConfig } from "../src/model/runtime-config.js";

const config: ModelRuntimeConfig = {
  deepseekApiKey: "test-secret",
  deepseekBaseUrl: "https://api.deepseek.com",
  deepseekModelId: "deepseek-flash",
  defaultTimeoutMs: 30_000,
  defaultMaxOutputTokens: 1024,
  defaultReasoning: "enabled"
};

test("model probe sends one fixed low-budget non-thinking request", async () => {
  let requestBody: Record<string, unknown> | undefined;
  let requestCount = 0;
  const result = await executeModelProbe(config, async (_input, init) => {
    requestCount += 1;
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      id: "probe-response",
      model: "deepseek-flash",
      choices: [{ message: { content: "桂芬儿 Core 模型连接测试成功。" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 8,
        total_tokens: 20,
        prompt_cache_hit_tokens: 0,
        prompt_cache_miss_tokens: 12
      }
    }), { status: 200, headers: { "content-type": "application/json" } });
  });

  assert.equal(requestCount, 1);
  assert.equal(requestBody?.model, "deepseek-flash");
  assert.equal(requestBody?.max_tokens, 64);
  assert.equal(requestBody?.stream, false);
  assert.deepEqual(requestBody?.thinking, { type: "disabled" });
  assert.equal(result.response.usage.totalTokens, 20);
  const output = formatModelProbeResult(result);
  assert.match(output, /缓存命中 Token：0/);
  assert.doesNotMatch(output, /test-secret/);
});

test("model probe refuses to run without an API key and makes no request", async () => {
  let called = false;
  await assert.rejects(
    executeModelProbe({ ...config, deepseekApiKey: undefined }, async () => {
      called = true;
      throw new Error("must not be called");
    }),
    /API Key 未配置/
  );
  assert.equal(called, false);
});
