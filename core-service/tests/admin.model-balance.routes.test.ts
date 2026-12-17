import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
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

test("DeepSeek balance refresh uses the stored key and returns only validated balance data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-model-balance-"));
  const app = buildApp({
    databasePath: join(directory, "core.sqlite"),
    logger: false,
    credentialMasterKey: masterKey,
    modelConfig,
    modelFetch: async (input, init) => {
      assert.equal(String(input), "https://api.deepseek.com/user/balance");
      assert.equal(init?.method, "GET");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer balance-test-key");
      return new Response(JSON.stringify({
        is_available: true,
        balance_infos: [
          { currency: "CNY", total_balance: "110.00", granted_balance: "10.00", topped_up_balance: "100.00" },
          { currency: "USD", total_balance: "3.50", granted_balance: "0.50", topped_up_balance: "3.00" }
        ]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  try {
    const setup = await app.inject({
      method: "POST",
      url: "/admin/api/setup",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788" },
      remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setup.statusCode, 200);
    const cookie = (setup.headers["set-cookie"] as string).split(";")[0]!;

    const saved = await app.inject({
      method: "PUT",
      url: "/admin/api/model/providers/deepseek/credential",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788", cookie },
      remoteAddress: "127.0.0.1",
      payload: { apiKey: "balance-test-key" }
    });
    assert.equal(saved.statusCode, 200);

    const result = await app.inject({
      method: "POST",
      url: "/admin/api/model/providers/deepseek/balance/refresh",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788", cookie },
      remoteAddress: "127.0.0.1",
      payload: {}
    });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.json().balances, [
      { currency: "CNY", totalBalance: "110.00", grantedBalance: "10.00", toppedUpBalance: "100.00" },
      { currency: "USD", totalBalance: "3.50", grantedBalance: "0.50", toppedUpBalance: "3.00" }
    ]);
    assert.equal(result.json().isAvailable, true);
    assert.equal(JSON.stringify(result.json()).includes("balance-test-key"), false);
    assert.equal(result.json().source, "DeepSeek 官方 /user/balance API");
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
