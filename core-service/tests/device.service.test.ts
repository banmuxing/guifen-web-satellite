import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";

const directories: string[] = [];
function setup() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-device-test-"));
  directories.push(directory);
  const database = openDatabase(join(directory, "core.sqlite"));
  const service = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "host-admin" };
  return { database, service, actor };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Core device pairing and token lifecycle", () => {
  it("stores only hashes for one-time pairing codes and device tokens", () => {
    const { database, service, actor } = setup();
    const principalId = service.provisionPrincipal(actor);
    const pairing = service.createPairingCode(principalId, "Android phone", actor);
    assert.equal(pairing.pairingCode.length, 32);
    const pairingRow = database.prepare("SELECT code_hash FROM device_pairing_codes WHERE id = ?")
      .get(pairing.pairingCodeId) as { code_hash: string };
    assert.notEqual(pairingRow.code_hash, pairing.pairingCode);
    assert.equal(pairingRow.code_hash.length, 64);

    const paired = service.consumePairingCode(pairing.pairingCode);
    assert.equal(paired.device.principalId, principalId);
    assert.equal(paired.device.deviceName, "Android phone");
    assert.deepEqual(paired.device.scopes, ["dialogue:read", "dialogue:write"]);
    const tokenRow = database.prepare("SELECT token_hash FROM device_tokens WHERE id = ?")
      .get(paired.device.id) as { token_hash: string };
    assert.notEqual(tokenRow.token_hash, paired.token);
    assert.equal(tokenRow.token_hash.length, 64);
    assert.equal(service.authenticateToken(paired.token)?.principalId, principalId);

    const eventRows = database.prepare("SELECT metadata_json FROM device_events").all() as Array<{ metadata_json: string }>;
    assert.doesNotMatch(JSON.stringify(eventRows), new RegExp(pairing.pairingCode));
    assert.doesNotMatch(JSON.stringify(eventRows), new RegExp(paired.token));
    database.close();
  });

  it("grants memory scopes only when explicitly requested at pairing-code creation", () => {
    const { database, service, actor } = setup();
    const principalId = service.provisionPrincipal(actor);
    const defaultPairing = service.createPairingCode(principalId, "Dialogue-only", actor);
    const defaultDevice = service.consumePairingCode(defaultPairing.pairingCode);
    assert.deepEqual(defaultDevice.device.scopes, ["dialogue:read", "dialogue:write"]);

    const memoryPairing = service.createPairingCode(
      principalId,
      "Trusted Web Satellite",
      actor,
      ["dialogue:read", "dialogue:write", "memory:read", "memory:write"]
    );
    const pairingRow = database.prepare("SELECT scopes_json FROM device_pairing_codes WHERE id = ?")
      .get(memoryPairing.pairingCodeId) as { scopes_json: string };
    assert.deepEqual(JSON.parse(pairingRow.scopes_json), [
      "dialogue:read", "dialogue:write", "memory:read", "memory:write"
    ]);
    const memoryDevice = service.consumePairingCode(memoryPairing.pairingCode);
    assert.deepEqual(memoryDevice.device.scopes, [
      "dialogue:read", "dialogue:write", "memory:read", "memory:write"
    ]);
    const pairingAudits = database.prepare("SELECT metadata_json FROM device_events WHERE event_type = 'pairing_code_created'")
      .all() as Array<{ metadata_json: string }>;
    const pairingAudit = pairingAudits
      .map(row => JSON.parse(row.metadata_json) as { pairingCodeId: string; scopes: string[] })
      .find(row => row.pairingCodeId === memoryPairing.pairingCodeId);
    assert.deepEqual(pairingAudit?.scopes, [
      "dialogue:read", "dialogue:write", "memory:read", "memory:write"
    ]);
    const pairedAudit = database.prepare("SELECT metadata_json FROM device_events WHERE event_type = 'paired' AND device_id = ?")
      .get(memoryDevice.device.id) as { metadata_json: string };
    assert.deepEqual(JSON.parse(pairedAudit.metadata_json).scopes, [
      "dialogue:read", "dialogue:write", "memory:read", "memory:write"
    ]);
    assert.throws(
      () => service.createPairingCode(principalId, "Invalid", actor, ["memory:write"] as never),
      /DEVICE_SCOPES_INVALID/
    );
    database.close();
  });

  it("consumes each pairing code exactly once and rejects expired codes", () => {
    const { database, service, actor } = setup();
    const principalId = service.provisionPrincipal(actor);
    const pairing = service.createPairingCode(principalId, "Desktop", actor);
    service.consumePairingCode(pairing.pairingCode);
    assert.throws(
      () => service.consumePairingCode(pairing.pairingCode),
      /DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED/
    );

    const expired = service.createPairingCode(principalId, "Old tablet", actor);
    database.prepare("UPDATE device_pairing_codes SET expires_at = ? WHERE id = ?")
      .run("2000-01-01T00:00:00.000Z", expired.pairingCodeId);
    assert.throws(
      () => service.consumePairingCode(expired.pairingCode),
      /DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED/
    );
    database.close();
  });

  it("binds devices to one principal and revocation takes effect immediately", () => {
    const { database, service, actor } = setup();
    const principalA = service.provisionPrincipal(actor);
    const principalB = service.provisionPrincipal(actor);
    const pairing = service.createPairingCode(principalA, "Laptop", actor);
    const paired = service.consumePairingCode(pairing.pairingCode);

    assert.throws(
      () => service.revokeDevice(principalB, paired.device.id, actor),
      /DEVICE_NOT_FOUND_OR_ALREADY_REVOKED/
    );
    assert.equal(service.authenticateToken(paired.token)?.principalId, principalA);
    service.revokeDevice(principalA, paired.device.id, actor);
    assert.equal(service.authenticateToken(paired.token), null);
    assert.equal(service.listDevices(principalB).length, 0);
    assert.equal(service.listDevices(principalA)[0]?.revokedAt !== null, true);
    database.close();
  });

  it("rejects malformed pairing codes and invalid device names", () => {
    const { database, service, actor } = setup();
    const principalId = service.provisionPrincipal(actor);
    assert.throws(() => service.createPairingCode(principalId, "   ", actor), /DEVICE_NAME_INVALID/);
    assert.throws(() => service.consumePairingCode("short"), /DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED/);
    database.close();
  });
});
