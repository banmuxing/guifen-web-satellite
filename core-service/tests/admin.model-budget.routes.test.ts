import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";

test("budget settings require explicit confirmation before hard enforcement", async () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-model-budget-api-"));
  const app = buildApp({ databasePath: join(directory, "core.sqlite"), logger: false });
  try {
    const origin = "http://127.0.0.1:8788";
    const setup = await app.inject({
      method: "POST",
      url: "/admin/api/setup",
      headers: { host: "127.0.0.1:8788", origin },
      remoteAddress: "127.0.0.1",
      payload: { password: "local-only-admin-password" }
    });
    assert.equal(setup.statusCode, 200);
    const cookie = (setup.headers["set-cookie"] as string).split(";")[0]!;
    const headers = { host: "127.0.0.1:8788", origin, cookie };

    const initial = await app.inject({
      method: "GET", url: "/admin/api/model/budget", headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(initial.statusCode, 200);
    assert.equal(initial.json().settings.hardLimitEnabled, false);

    const missingConfirmation = await app.inject({
      method: "PUT", url: "/admin/api/model/budget", headers, remoteAddress: "127.0.0.1",
      payload: { dailyLimitCny: "10.00", monthlyLimitCny: "100.00", hardLimitEnabled: true }
    });
    assert.equal(missingConfirmation.statusCode, 400);

    const saved = await app.inject({
      method: "PUT", url: "/admin/api/model/budget", headers, remoteAddress: "127.0.0.1",
      payload: {
        dailyLimitCny: "10.00",
        monthlyLimitCny: "100.00",
        hardLimitEnabled: true,
        confirmation: "ENABLE HARD MODEL BUDGET"
      }
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().settings.dailyLimitMicros, 10_000_000);
    assert.equal(saved.json().settings.monthlyLimitMicros, 100_000_000);
    assert.equal(saved.json().settings.hardLimitEnabled, true);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
