import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { ModelService } from "../src/model/model.service.js";
import type { ModelRuntimeConfig } from "../src/model/runtime-config.js";

const password = "local-only-admin-password";
const masterKey = Buffer.from("0123456789abcdef0123456789abcdef", "utf8");
const modelConfig: ModelRuntimeConfig = {
  deepseekBaseUrl: "https://api.deepseek.com",
  deepseekModelId: "deepseek-flash",
  defaultTimeoutMs: 1_000,
  defaultMaxOutputTokens: 64,
  defaultReasoning: "disabled"
};

function response(): Response {
  return new Response(JSON.stringify({
    id: "mock-response",
    model: "deepseek-flash",
    choices: [{ message: { content: "mock response" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
  }), { status: 200, headers: { "content-type": "application/json" } });
}

test("encrypted admin credential becomes the runtime key without a live call and survives restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-model-runtime-key-"));
  const databasePath = join(directory, "core.sqlite");
  let networkCalls = 0;
  let authorization: string | null = null;
  const fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit) => {
    networkCalls += 1;
    authorization = new Headers(init?.headers).get("authorization");
    return response();
  };

  const first = buildApp({
    databasePath,
    logger: false,
    credentialMasterKey: masterKey,
    modelConfig,
    modelFetch: fetchImpl
  });
  try {
    const setup = await first.inject({
      method: "POST",
      url: "/admin/api/setup",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788" },
      remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setup.statusCode, 200);
    const cookie = (setup.headers["set-cookie"] as string).split(";")[0]!;

    const saved = await first.inject({
      method: "PUT",
      url: "/admin/api/model/providers/deepseek/credential",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788", cookie },
      remoteAddress: "127.0.0.1",
      payload: { apiKey: "stored-test-key" }
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(networkCalls, 0);
    assert.equal(JSON.stringify(saved.json()).includes("stored-test-key"), false);

    const service = (first as unknown as { modelService: ModelService }).modelService;
    await service.generate({
      requestId: "mock-runtime-call-1",
      messages: [{ role: "user", content: "test only" }]
    });
    assert.equal(networkCalls, 1);
    assert.equal(authorization, "Bearer stored-test-key");
  } finally {
    await first.close();
  }

  const second = buildApp({
    databasePath,
    logger: false,
    credentialMasterKey: masterKey,
    modelConfig,
    modelFetch: fetchImpl
  });
  try {
    const service = (second as unknown as { modelService: ModelService }).modelService;
    await service.generate({
      requestId: "mock-runtime-call-2",
      messages: [{ role: "user", content: "restart test only" }]
    });
    assert.equal(networkCalls, 2);
    assert.equal(authorization, "Bearer stored-test-key");
  } finally {
    await second.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
