import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import Database from "better-sqlite3";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { buildApp } from "../src/app.js";

const directories: string[] = [];
const allowedOrigin = "https://guifen.example.test";

function setup() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-device-v10-routes-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const database = openDatabase(databasePath);
  const devices = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "host-admin" };
  const principalId = devices.provisionPrincipal(actor);
  const pairing = devices.createPairingCode(principalId, "管理员批准的 Satellite", actor);
  const collisionPairing = devices.createPairingCode(principalId, "第二个管理员批准终端", actor);
  database.close();
  const app = buildApp({ databasePath, logger: false, allowedOrigin });
  return { app, databasePath, pairing, collisionPairing };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core v1 terminal pairing HTTP contract", () => {

  it("returns a non-disclosing 409 for an already-bound terminal and preserves the second code", async () => {
    const state = setup();
    const terminal = {
      protocolVersion: 1,
      terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174020",
      terminalType: "web",
      platform: "browser",
      capabilities: ["dialogue"]
    };
    const first = await state.app.inject({
      method: "POST", url: "/core/v1/pair", headers: { origin: allowedOrigin },
      payload: { ...terminal, pairingCode: state.pairing.pairingCode }
    });
    assert.equal(first.statusCode, 201, first.body);

    const conflict = await state.app.inject({
      method: "POST", url: "/core/v1/pair", headers: { origin: allowedOrigin },
      payload: { ...terminal, pairingCode: state.collisionPairing.pairingCode }
    });
    assert.equal(conflict.statusCode, 409);
    assert.deepEqual(conflict.json(), { error: "DEVICE_TERMINAL_ALREADY_PAIRED" });
    assert.doesNotMatch(conflict.body, /管理员批准|principal|deviceId|scopes/);

    const database = new Database(state.databasePath, { readonly: true });
    try {
      const code = database.prepare("SELECT used_at FROM device_pairing_codes WHERE id = ?")
        .get(state.collisionPairing.pairingCodeId) as { used_at: string | null };
      assert.equal(code.used_at, null);
    } finally {
      database.close();
      await state.app.close();
    }
  });

  it("rejects unknown capability declarations without consuming the pairing code", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "POST", url: "/core/v1/pair", headers: { origin: allowedOrigin },
      payload: {
        protocolVersion: 1,
        terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174021",
        terminalType: "web",
        platform: "browser",
        capabilities: ["dialogue", "mcp.unrestricted"],
        pairingCode: state.pairing.pairingCode
      }
    });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: "DEVICE_PAIRING_REQUEST_INVALID" });
    await state.app.close();
  });

  it("accepts a v1 terminal declaration and ignores a legacy client deviceName override", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: { origin: allowedOrigin },
      payload: {
        protocolVersion: 1,
        terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174010",
        terminalType: "web",
        platform: "browser",
        clientVersion: "0.8.2",
        capabilities: ["dialogue", "camera.capture"],
        pairingCode: state.pairing.pairingCode,
        deviceName: "攻击者覆盖的名称"
      }
    });

    assert.equal(response.statusCode, 201, response.body);
    const cookie = String(response.headers["set-cookie"]).split(";")[0]!;
    const me = await state.app.inject({
      method: "GET",
      url: "/core/v1/me",
      headers: { cookie }
    });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().device.deviceName, "管理员批准的 Satellite");

    const database = new Database(state.databasePath, { readonly: true });
    try {
      const row = database.prepare("SELECT terminal_id, protocol_version, terminal_type, platform, client_version, capabilities_json, device_name FROM device_tokens")
        .get() as Record<string, unknown>;
      assert.equal(row.terminal_id, "guifen-web-123e4567-e89b-42d3-a456-426614174010");
      assert.equal(row.protocol_version, 1);
      assert.equal(row.terminal_type, "web");
      assert.equal(row.platform, "browser");
      assert.equal(row.client_version, "0.8.2");
      assert.deepEqual(JSON.parse(String(row.capabilities_json)), ["dialogue", "camera.capture"]);
      assert.equal(row.device_name, "管理员批准的 Satellite");
    } finally {
      database.close();
      await state.app.close();
    }
  });

  it("keeps legacy pairing metadata NULL and never trusts a legacy deviceName field", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: { origin: allowedOrigin },
      payload: {
        pairingCode: state.pairing.pairingCode,
        deviceName: "不应覆盖管理员名称"
      }
    });

    assert.equal(response.statusCode, 201, response.body);
    const cookie = String(response.headers["set-cookie"]).split(";")[0]!;
    const me = await state.app.inject({
      method: "GET",
      url: "/core/v1/me",
      headers: { cookie }
    });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().device.deviceName, "管理员批准的 Satellite");

    const database = new Database(state.databasePath, { readonly: true });
    try {
      const row = database.prepare("SELECT terminal_id, protocol_version, terminal_type, platform, client_version, capabilities_json FROM device_tokens")
        .get() as Record<string, unknown>;
      for (const column of Object.keys(row)) assert.equal(row[column], null, column + " must remain NULL for legacy pairing");
    } finally {
      database.close();
      await state.app.close();
    }
  });

  it("rejects incomplete v1 declarations instead of silently downgrading them to legacy", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: { origin: allowedOrigin },
      payload: {
        protocolVersion: 1,
        terminalType: "web",
        platform: "browser",
        pairingCode: state.pairing.pairingCode
      }
    });
    assert.equal(response.statusCode, 400);
    await state.app.close();
  });

  it("rejects unsupported protocol versions without consuming the pairing code", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: { origin: allowedOrigin },
      payload: {
        protocolVersion: 2,
        terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174011",
        terminalType: "web",
        platform: "browser",
        pairingCode: state.pairing.pairingCode
      }
    });
    assert.equal(response.statusCode, 400);

    const retry = await state.app.inject({
      method: "POST",
      url: "/core/v1/pair",
      headers: { origin: allowedOrigin },
      payload: { pairingCode: state.pairing.pairingCode }
    });
    assert.equal(retry.statusCode, 201);
    await state.app.close();
  });
});
