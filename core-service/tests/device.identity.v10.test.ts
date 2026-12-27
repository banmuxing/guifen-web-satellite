import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import Database from "better-sqlite3";
import { openDatabase } from "../src/database.js";
import { runMigrations, type CoreMigration } from "../src/migrations.js";
import { identityMigrationV1 } from "../src/identity/identity.migrations.js";
import { dialogueMigrationV2 } from "../src/dialogue/dialogue.migrations.js";
import { cognitionMigrationV3, cognitionMemoryContextMigrationV6 } from "../src/cognition/cognition.migrations.js";
import { memoryMigrationV4, memorySearchMigrationV5, memoryDeletionLedgerMigrationV7 } from "../src/memory/memory.migrations.js";
import { deviceMigrationV8, deviceMemoryScopesMigrationV9, deviceTerminalIdentityMigrationV10 } from "../src/device/device.migrations.js";
import { DeviceService } from "../src/device/device.service.js";
import { coreAdminMigrationV11 } from "../src/admin/admin.migrations.js";
import { growthProvenanceMigrationV12 } from "../src/growth/growth.migrations.js";
import { growthAuditPrincipalScopeMigrationV13 } from "../src/growth/growth-audit-scope.migrations.js";

const migrationsV1ToV13: CoreMigration[] = [
  identityMigrationV1,
  dialogueMigrationV2,
  cognitionMigrationV3,
  memoryMigrationV4,
  memorySearchMigrationV5,
  cognitionMemoryContextMigrationV6,
  memoryDeletionLedgerMigrationV7,
  deviceMigrationV8,
  deviceMemoryScopesMigrationV9,
  deviceTerminalIdentityMigrationV10,
  coreAdminMigrationV11,
  growthProvenanceMigrationV12,
  growthAuditPrincipalScopeMigrationV13
];

const directories: string[] = [];
const databases: Array<ReturnType<typeof openDatabase>> = [];

function createLegacyDatabase(path: string, version: 7 | 9): Database.Database {
  const database = new Database(path);
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  runMigrations(database, migrationsV1ToV13.filter(migration => migration.version <= version));
  return database;
}

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "guifen-device-v10-test-"));
  directories.push(directory);
  return directory;
}

function setupService() {
  const database = openDatabase(":memory:");
  databases.push(database);
  const service = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "host-admin" };
  const principalA = service.provisionPrincipal(actor);
  const principalB = service.provisionPrincipal(actor);
  return { database, service, actor, principalA, principalB };
}

type PairingMetadata = {
  protocolVersion: 1;
  terminalId: string;
  terminalType: "web";
  platform: "browser";
  clientVersion?: string;
  capabilities?: string[];
};

type PairingResult = {
  token: string;
  device: { id: string; deviceName: string; scopes: string[] };
};

function consumeV1Pairing(
  service: DeviceService,
  pairingCode: string,
  metadata: PairingMetadata
): PairingResult {
  const consume = service.consumePairingCode as unknown as (
    code: string,
    terminal: PairingMetadata
  ) => PairingResult;
  return consume.call(service, pairingCode, metadata);
}


function workerPath(): string {
  return fileURLToPath(new URL("./device.identity.v10.worker.js", import.meta.url));
}

function waitForWorkerMessage(
  child: ChildProcess,
  predicate: (message: any) => boolean
): Promise<any> {
  return new Promise((resolve, reject) => {
    const onMessage = (message: any) => {
      if (!predicate(message)) return;
      child.off("message", onMessage);
      resolve(message);
    };
    child.on("message", onMessage);
    child.once("error", reject);
    child.once("exit", code => {
      if (code !== 0) reject(new Error("SQLite test worker exited with code " + code));
    });
  });
}

function startLockWorker(path: string, holdMs = 350): ChildProcess {
  return fork(workerPath(), ["hold-lock", path, String(holdMs)], {
    stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
}

function startPairWorker(path: string, pairingCode: string, metadata: PairingMetadata): ChildProcess {
  return fork(workerPath(), ["pair", path, pairingCode, JSON.stringify(metadata)], {
    stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core device identity v10 migration", () => {
  it("upgrades a real v9 database to v34 and preserves every legacy device field with NULL terminal metadata", () => {
    const directory = createDirectory();
    const path = join(directory, "core.sqlite");
    const legacy = createLegacyDatabase(path, 9);
    const now = "2026-12-15T00:00:00.000Z";
    legacy.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("legacy-principal", now);
    const insertLegacyDevice = legacy.prepare(`
      INSERT INTO device_tokens (
        id, principal_id, device_name, token_hash, scopes_json,
        created_at, last_used_at, expires_at, revoked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertLegacyDevice.run(
      "legacy-device", "legacy-principal", "旧版浏览器", "a".repeat(64),
      '["dialogue:read","dialogue:write"]', now, now,
      "2099-01-01T00:00:00.000Z", null
    );
    insertLegacyDevice.run(
      "legacy-revoked-device", "legacy-principal", "已撤销浏览器", "c".repeat(64),
      '["dialogue:read","dialogue:write"]', now, null,
      "2099-01-01T00:00:00.000Z", "2026-12-15T00:10:00.000Z"
    );
    insertLegacyDevice.run(
      "legacy-expired-device", "legacy-principal", "已过期浏览器", "d".repeat(64),
      '["dialogue:read","dialogue:write"]', now, now,
      "2000-01-01T00:00:00.000Z", null
    );
    const insertLegacyEvent = legacy.prepare(`
      INSERT INTO device_events (
        id, principal_id, device_id, event_type, actor_type, actor_id,
        reason_code, metadata_json, recorded_at
      ) VALUES (?, ?, ?, 'paired', 'system', ?, 'LEGACY_FIXTURE', '{}', ?)
    `);
    insertLegacyEvent.run("legacy-event", "legacy-principal", "legacy-device", "legacy-device", now);
    insertLegacyEvent.run("legacy-revoked-event", "legacy-principal", "legacy-revoked-device", "legacy-revoked-device", now);
    insertLegacyEvent.run("legacy-expired-event", "legacy-principal", "legacy-expired-device", "legacy-expired-device", now);
    legacy.prepare(`
      INSERT INTO device_pairing_codes (
        id, principal_id, code_hash, device_name, created_at, expires_at,
        used_at, created_by, scopes_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "legacy-code", "legacy-principal", "b".repeat(64), "待配对旧终端",
      now, "2099-01-01T00:00:00.000Z", null, "host-admin",
      '["dialogue:read","dialogue:write"]'
    );
    legacy.close();

    const upgraded = openDatabase(path);
    databases.push(upgraded);
    const migration = upgraded.prepare(
      "SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 1"
    ).get() as { version: number; name: string };
    assert.equal(migration.version, 34);
    assert.equal(migration.name, "growth_reflection_runs_and_candidate_audit");

    const legacyDevices = upgraded.prepare("SELECT * FROM device_tokens ORDER BY id")
      .all() as Array<Record<string, unknown>>;
    assert.equal(legacyDevices.length, 3);
    const expectedLegacyDevices = [
      { id: "legacy-device", name: "旧版浏览器", hash: "a".repeat(64), lastUsed: now, expires: "2099-01-01T00:00:00.000Z", revoked: null },
      { id: "legacy-revoked-device", name: "已撤销浏览器", hash: "c".repeat(64), lastUsed: null, expires: "2099-01-01T00:00:00.000Z", revoked: "2026-12-15T00:10:00.000Z" },
      { id: "legacy-expired-device", name: "已过期浏览器", hash: "d".repeat(64), lastUsed: now, expires: "2000-01-01T00:00:00.000Z", revoked: null }
    ];
    for (const expected of expectedLegacyDevices) {
      const device = legacyDevices.find(row => row.id === expected.id);
      assert.ok(device, "legacy device must survive migration: " + expected.id);
      assert.equal(device.principal_id, "legacy-principal");
      assert.equal(device.device_name, expected.name);
      assert.equal(device.token_hash, expected.hash);
      assert.equal(device.scopes_json, '["dialogue:read","dialogue:write"]');
      assert.equal(device.created_at, now);
      assert.equal(device.last_used_at, expected.lastUsed);
      assert.equal(device.expires_at, expected.expires);
      assert.equal(device.revoked_at, expected.revoked);
      for (const column of [
        "terminal_id", "protocol_version", "terminal_type",
        "platform", "client_version", "capabilities_json"
      ]) assert.equal(device[column], null, column + " must remain NULL for legacy devices");
    }

    const pairing = upgraded.prepare("SELECT code_hash, used_at, scopes_json FROM device_pairing_codes WHERE id = ?")
      .get("legacy-code") as { code_hash: string; used_at: string | null; scopes_json: string };
    assert.deepEqual(pairing, {
      code_hash: "b".repeat(64),
      used_at: null,
      scopes_json: '["dialogue:read","dialogue:write"]'
    });
    assert.equal((upgraded.prepare("SELECT COUNT(*) AS count FROM device_events").get() as { count: number }).count, 3);
    assert.deepEqual(upgraded.pragma("foreign_key_check"), []);

    const index = (upgraded.pragma("index_list('device_tokens')") as Array<{ name: string; unique: number }>)
      .find(item => item.name === "device_tokens_principal_terminal_active");
    assert.ok(index, "terminal lookup index must exist");
    assert.equal(index.unique, 0, "terminal lookup index must not be UNIQUE");
    const indexedColumns = (upgraded.pragma("index_info('device_tokens_principal_terminal_active')") as Array<{ name: string }>)
      .map(item => item.name);
    assert.deepEqual(indexedColumns, ["principal_id", "terminal_id", "revoked_at", "expires_at"]);
  });

  it("upgrades a real v7 database directly to v34 without losing existing principal data", () => {
    const directory = createDirectory();
    const path = join(directory, "core.sqlite");
    const legacy = createLegacyDatabase(path, 7);
    legacy.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)")
      .run("v7-principal", "2026-12-15T00:00:00.000Z");
    legacy.close();

    const upgraded = openDatabase(path);
    databases.push(upgraded);
    const rows = upgraded.prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all() as Array<{ version: number }>;
    assert.deepEqual(rows.map(row => row.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34]);
    assert.equal((upgraded.prepare("SELECT id FROM principals WHERE id = ?")
      .get("v7-principal") as { id: string }).id, "v7-principal");
    assert.deepEqual(upgraded.pragma("foreign_key_check"), []);
  });
});

describe("Core device terminal binding service", () => {
  it("binds a v1 terminal while capabilities never expand the approved scopes", () => {
    const { database, service, actor, principalA } = setupService();
    const pairing = service.createPairingCode(principalA, "管理员批准的 Web 终端", actor);
    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174000";
    const paired = consumeV1Pairing(service, pairing.pairingCode, {
      protocolVersion: 1,
      terminalId,
      terminalType: "web",
      platform: "browser",
      clientVersion: "0.8.2",
      capabilities: ["dialogue", "camera.capture", "audio.input"]
    });

    const row = database.prepare("SELECT * FROM device_tokens WHERE id = ?")
      .get(paired.device.id) as Record<string, unknown>;
    assert.equal(row.terminal_id, terminalId);
    assert.equal(row.protocol_version, 1);
    assert.equal(row.terminal_type, "web");
    assert.equal(row.platform, "browser");
    assert.equal(row.client_version, "0.8.2");
    assert.deepEqual(JSON.parse(String(row.capabilities_json)), ["dialogue", "camera.capture", "audio.input"]);
    assert.deepEqual(paired.device.scopes, ["dialogue:read", "dialogue:write"]);
    const audit = database.prepare("SELECT metadata_json FROM device_events WHERE device_id = ? AND event_type = 'paired'")
      .get(paired.device.id) as { metadata_json: string };
    assert.equal(JSON.parse(audit.metadata_json).terminalId, terminalId);
    assert.doesNotMatch(audit.metadata_json, new RegExp(paired.token));
  });

  it("rejects an active terminalId collision before consuming the second pairing code", () => {
    const { database, service, actor, principalA } = setupService();
    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174001";
    const metadata: PairingMetadata = {
      protocolVersion: 1, terminalId, terminalType: "web", platform: "browser"
    };
    const first = service.createPairingCode(principalA, "First terminal", actor);
    consumeV1Pairing(service, first.pairingCode, metadata);

    const second = service.createPairingCode(principalA, "Second terminal", actor);
    assert.throws(
      () => consumeV1Pairing(service, second.pairingCode, metadata),
      /DEVICE_TERMINAL_ALREADY_PAIRED/
    );
    const code = database.prepare("SELECT used_at FROM device_pairing_codes WHERE id = ?")
      .get(second.pairingCodeId) as { used_at: string | null };
    assert.equal(code.used_at, null, "conflict must not consume the pairing code");
  });

  it("allows the same terminalId for another principal", () => {
    const { service, actor, principalA, principalB } = setupService();
    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174002";
    const metadata: PairingMetadata = {
      protocolVersion: 1, terminalId, terminalType: "web", platform: "browser"
    };
    const first = service.createPairingCode(principalA, "Principal A", actor);
    const second = service.createPairingCode(principalB, "Principal B", actor);
    const a = consumeV1Pairing(service, first.pairingCode, metadata);
    const b = consumeV1Pairing(service, second.pairingCode, metadata);
    assert.notEqual(a.device.id, b.device.id);
  });

  it("allows the same terminalId to pair again after the original device is revoked", () => {
    const { service, actor, principalA } = setupService();
    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174003";
    const metadata: PairingMetadata = {
      protocolVersion: 1, terminalId, terminalType: "web", platform: "browser"
    };
    const firstCode = service.createPairingCode(principalA, "First", actor);
    const first = consumeV1Pairing(service, firstCode.pairingCode, metadata);
    service.revokeDevice(principalA, first.device.id, actor);
    const secondCode = service.createPairingCode(principalA, "Second", actor);
    const second = consumeV1Pairing(service, secondCode.pairingCode, metadata);
    assert.notEqual(first.device.id, second.device.id);
    assert.equal(service.authenticateToken(first.token), null);
  });

  it("allows the same terminalId to pair again after the original device expires", () => {
    const { database, service, actor, principalA } = setupService();
    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174004";
    const metadata: PairingMetadata = {
      protocolVersion: 1, terminalId, terminalType: "web", platform: "browser"
    };
    const firstCode = service.createPairingCode(principalA, "Expired", actor);
    const first = consumeV1Pairing(service, firstCode.pairingCode, metadata);
    database.prepare("UPDATE device_tokens SET expires_at = ? WHERE id = ?")
      .run("2000-01-01T00:00:00.000Z", first.device.id);

    const secondCode = service.createPairingCode(principalA, "Replacement", actor);
    const second = consumeV1Pairing(service, secondCode.pairingCode, metadata);
    assert.notEqual(first.device.id, second.device.id);
    const old = database.prepare("SELECT revoked_at, expires_at FROM device_tokens WHERE id = ?")
      .get(first.device.id) as { revoked_at: string | null; expires_at: string };
    assert.equal(old.revoked_at, null, "expiry must not be rewritten as revocation");
    assert.equal(old.expires_at, "2000-01-01T00:00:00.000Z");
  });
  it("serializes two real concurrent processes competing for the same terminalId", async () => {
    const directory = createDirectory();
    const path = join(directory, "concurrent.sqlite");
    const database = openDatabase(path);
    const service = new DeviceService(database);
    const actor = { actorType: "user" as const, actorId: "host-admin" };
    const principalId = service.provisionPrincipal(actor);
    const first = service.createPairingCode(principalId, "Concurrent A", actor);
    const second = service.createPairingCode(principalId, "Concurrent B", actor);
    database.close();

    const metadata: PairingMetadata = {
      protocolVersion: 1,
      terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174030",
      terminalType: "web",
      platform: "browser"
    };
    const a = startPairWorker(path, first.pairingCode, metadata);
    const b = startPairWorker(path, second.pairingCode, metadata);
    const aReady = waitForWorkerMessage(a, message => message?.ready === true);
    const bReady = waitForWorkerMessage(b, message => message?.ready === true);
    await Promise.all([aReady, bReady]);

    const aResult = waitForWorkerMessage(a, message => message?.done === true);
    const bResult = waitForWorkerMessage(b, message => message?.done === true);
    a.send("go");
    b.send("go");
    const results = await Promise.all([aResult, bResult]);

    assert.equal(results.filter(result => result.outcome === "success").length, 1);
    assert.equal(results.filter(result => result.error === "DEVICE_TERMINAL_ALREADY_PAIRED").length, 1);

    const verify = new Database(path, { readonly: true });
    try {
      const devices = verify.prepare(
        "SELECT id FROM device_tokens WHERE principal_id = ? AND terminal_id = ? AND revoked_at IS NULL AND expires_at > ?"
      ).all(principalId, metadata.terminalId, new Date().toISOString());
      assert.equal(devices.length, 1);
      const used = verify.prepare(
        "SELECT COUNT(*) AS count FROM device_pairing_codes WHERE principal_id = ? AND used_at IS NOT NULL"
      ).get(principalId) as { count: number };
      assert.equal(used.count, 1);
      const paired = verify.prepare(
        "SELECT COUNT(*) AS count FROM device_events WHERE principal_id = ? AND event_type = 'paired'"
      ).get(principalId) as { count: number };
      assert.equal(paired.count, 1);
    } finally {
      verify.close();
    }
  });

  it("uses lock-acquisition time when an existing terminal expires while pairing waits", async () => {
    const directory = createDirectory();
    const path = join(directory, "terminal-expiry-lock.sqlite");
    const database = openDatabase(path);
    const service = new DeviceService(database);
    const actor = { actorType: "user" as const, actorId: "host-admin" };
    const principalId = service.provisionPrincipal(actor);
    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174031";
    const metadata: PairingMetadata = {
      protocolVersion: 1, terminalId, terminalType: "web", platform: "browser"
    };
    const original = service.createPairingCode(principalId, "Expiring terminal", actor);
    const oldDevice = consumeV1Pairing(service, original.pairingCode, metadata);
    const next = service.createPairingCode(principalId, "Replacement terminal", actor);
    database.prepare("UPDATE device_tokens SET expires_at = ? WHERE id = ?")
      .run(new Date(Date.now() + 120).toISOString(), oldDevice.device.id);
    database.close();

    const lock = startLockWorker(path, 350);
    await waitForWorkerMessage(lock, message => message?.ready === true);
    const waitingDatabase = new Database(path);
    waitingDatabase.pragma("busy_timeout = 5000");
    try {
      const waitingService = new DeviceService(waitingDatabase);
      const replacement = consumeV1Pairing(waitingService, next.pairingCode, metadata);
      assert.notEqual(replacement.device.id, oldDevice.device.id);
    } finally {
      waitingDatabase.close();
    }
    await new Promise<void>((resolve, reject) => {
      lock.once("exit", code => code === 0 ? resolve() : reject(new Error("lock worker failed: " + code)));
    });
  });

  it("rejects a pairing code that expires while waiting for the SQLite write lock", async () => {
    const directory = createDirectory();
    const path = join(directory, "pairing-expiry-lock.sqlite");
    const database = openDatabase(path);
    const service = new DeviceService(database);
    const actor = { actorType: "user" as const, actorId: "host-admin" };
    const principalId = service.provisionPrincipal(actor);
    const pairing = service.createPairingCode(principalId, "Short-lived pairing", actor);
    database.prepare("UPDATE device_pairing_codes SET expires_at = ? WHERE id = ?")
      .run(new Date(Date.now() + 120).toISOString(), pairing.pairingCodeId);
    database.close();

    const lock = startLockWorker(path, 350);
    await waitForWorkerMessage(lock, message => message?.ready === true);
    const waitingDatabase = new Database(path);
    waitingDatabase.pragma("busy_timeout = 5000");
    try {
      const waitingService = new DeviceService(waitingDatabase);
      assert.throws(
        () => waitingService.consumePairingCode(pairing.pairingCode),
        /DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED/
      );
      const row = waitingDatabase.prepare("SELECT used_at FROM device_pairing_codes WHERE id = ?")
        .get(pairing.pairingCodeId) as { used_at: string | null };
      assert.equal(row.used_at, null);
    } finally {
      waitingDatabase.close();
    }
    await new Promise<void>((resolve, reject) => {
      lock.once("exit", code => code === 0 ? resolve() : reject(new Error("lock worker failed: " + code)));
    });
  });

  it("allows only one of two real concurrent processes to consume the same pairing code", async () => {
    const directory = createDirectory();
    const path = join(directory, "same-code-concurrent.sqlite");
    const database = openDatabase(path);
    const service = new DeviceService(database);
    const actor = { actorType: "user" as const, actorId: "host-admin" };
    const principalId = service.provisionPrincipal(actor);
    const pairing = service.createPairingCode(principalId, "One-time terminal", actor);
    database.close();

    const metadata: PairingMetadata = {
      protocolVersion: 1,
      terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174032",
      terminalType: "web",
      platform: "browser"
    };
    const a = startPairWorker(path, pairing.pairingCode, metadata);
    const b = startPairWorker(path, pairing.pairingCode, metadata);
    const aReady = waitForWorkerMessage(a, message => message?.ready === true);
    const bReady = waitForWorkerMessage(b, message => message?.ready === true);
    await Promise.all([aReady, bReady]);

    const aResult = waitForWorkerMessage(a, message => message?.done === true);
    const bResult = waitForWorkerMessage(b, message => message?.done === true);
    a.send("go");
    b.send("go");
    const results = await Promise.all([aResult, bResult]);

    assert.equal(results.filter(result => result.outcome === "success").length, 1);
    assert.equal(results.filter(result =>
      result.error === "DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED"
    ).length, 1);

    const verify = new Database(path, { readonly: true });
    try {
      const devices = verify.prepare(
        "SELECT id FROM device_tokens WHERE principal_id = ?"
      ).all(principalId);
      assert.equal(devices.length, 1);
      const paired = verify.prepare(
        "SELECT COUNT(*) AS count FROM device_events WHERE principal_id = ? AND event_type = 'paired'"
      ).get(principalId) as { count: number };
      assert.equal(paired.count, 1);
    } finally {
      verify.close();
    }
  });

});
