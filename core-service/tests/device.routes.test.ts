import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { buildApp } from "../src/app.js";

const directories: string[] = [];
const allowedOrigin = "https://guifen.example.test";

function setup() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-device-routes-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const database = openDatabase(databasePath);
  const devices = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "host-admin" };
  const principalId = devices.provisionPrincipal(actor);
  const pairing = devices.createPairingCode(principalId, "Browser terminal", actor);
  database.close();
  const app = buildApp({ databasePath, logger: false, allowedOrigin });
  return { app, pairing, principalId };
}

function originHeaders() {
  return { origin: allowedOrigin };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core device HTTP pairing routes", () => {
  it("exposes a non-sensitive connectivity probe for browser-side diagnostics", async () => {
    const state = setup();
    const response = await state.app.inject({ method: "GET", url: "/core/v1/connectivity" });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), {
      service: "guifen-core", status: "reachable", apiVersion: 1
    });
    await state.app.close();
  });

  it("pairs a device with a secure HttpOnly cookie and never returns its token or principal ID", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: state.pairing.pairingCode }
    });

    assert.equal(response.statusCode, 201);
    assert.equal(response.headers["cache-control"], "no-store");
    const setCookie = response.headers["set-cookie"];
    assert.equal(typeof setCookie, "string");
    assert.match(setCookie as string, /^__Secure-guifen_core=[A-Za-z0-9_-]{43};/);
    assert.match(setCookie as string, /Path=\/core\//);
    assert.match(setCookie as string, /HttpOnly/);
    assert.match(setCookie as string, /Secure/);
    assert.match(setCookie as string, /SameSite=Strict/);
    assert.doesNotMatch(response.body, new RegExp(state.pairing.pairingCode));
    assert.doesNotMatch(response.body, /principalId/);
    assert.doesNotMatch(response.body, /token/);

    const cookie = (setCookie as string).split(";")[0]!;
    const me = await state.app.inject({
      method: "GET",
      url: "/core/v1/me",
      headers: { cookie }
    });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().device.deviceName, "Browser terminal");
    assert.equal(me.json().device.id.length > 0, true);
    assert.equal("principalId" in me.json().device, false);

    await state.app.close();
  });

  it("rejects missing and foreign Origin headers without consuming the one-time pairing code", async () => {
    const state = setup();
    const missing = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      payload: { pairingCode: state.pairing.pairingCode }
    });
    assert.equal(missing.statusCode, 403);

    const foreign = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: { origin: "https://attacker.example" },
      payload: { pairingCode: state.pairing.pairingCode }
    });
    assert.equal(foreign.statusCode, 403);

    const valid = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: state.pairing.pairingCode }
    });
    assert.equal(valid.statusCode, 201);
    await state.app.close();
  });

  it("revokes the current device on logout and clears the cookie", async () => {
    const state = setup();
    const paired = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: state.pairing.pairingCode }
    });
    const setCookie = paired.headers["set-cookie"] as string;
    const cookie = setCookie.split(";")[0]!;

    const logout = await state.app.inject({
      method: "POST",
      url: "/core/v1/logout",
      headers: { ...originHeaders(), cookie }
    });
    assert.equal(logout.statusCode, 204);
    const cleared = logout.headers["set-cookie"] as string;
    assert.match(cleared, /Max-Age=0/);
    assert.match(cleared, /HttpOnly/);
    assert.match(cleared, /Secure/);

    const me = await state.app.inject({
      method: "GET",
      url: "/core/v1/me",
      headers: { cookie }
    });
    assert.equal(me.statusCode, 401);
    await state.app.close();
  });

  it("rejects duplicate device cookie names instead of selecting an ambiguous credential", async () => {
    const state = setup();
    const paired = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: state.pairing.pairingCode }
    });
    const setCookie = paired.headers["set-cookie"] as string;
    const token = setCookie.split(";")[0]!;
    const me = await state.app.inject({
      method: "GET",
      url: "/core/v1/me",
      headers: { cookie: token + "; __Secure-guifen_core =" + token.split("=")[1] }
    });
    assert.equal(me.statusCode, 401);
    await state.app.close();
  });

  it("fails closed when the allowed public Origin is not configured", async () => {
    const state = setup();
    await state.app.close();
    const app = buildApp({ databasePath: join(directories[0]!, "core.sqlite"), logger: false, allowedOrigin: "" });
    const response = await app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: state.pairing.pairingCode }
    });
    assert.equal(response.statusCode, 503);
    await app.close();

    const insecure = buildApp({
      databasePath: join(directories[0]!, "core.sqlite"),
      logger: false,
      allowedOrigin: "http://guifen.example.test"
    });
    const insecureResponse = await insecure.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: state.pairing.pairingCode }
    });
    assert.equal(insecureResponse.statusCode, 503);
    await insecure.close();
  });

  it("rate limits repeated pairing attempts per direct proxy peer", async () => {
    const state = setup();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await state.app.inject({
        method: "POST",
        url: "/core/v1/pair",
        headers: originHeaders(),
        payload: { pairingCode: "A".repeat(32) }
      });
      assert.equal(response.statusCode, 401);
    }
    const limited = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: originHeaders(),
      payload: { pairingCode: "A".repeat(32) }
    });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.headers["retry-after"], "300");
    await state.app.close();
  });
});
