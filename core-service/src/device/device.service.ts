import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export type DeviceScope = "dialogue:read" | "dialogue:write" | "memory:read" | "memory:write" | "memory:delete";
export interface DeviceActor {
  actorType: "user" | "system";
  actorId: string | null;
}
export interface DeviceRecord {
  id: string;
  principalId: string;
  deviceName: string;
  scopes: DeviceScope[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
}
export interface AuthenticatedDevice extends DeviceRecord {}

interface PairingCodeRow {
  id: string;
  principal_id: string;
  device_name: string;
  expires_at: string;
  scopes_json: string;
}
interface DeviceTokenRow {
  id: string;
  principal_id: string;
  device_name: string;
  scopes_json: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
  revoked_at: string | null;
}

export interface DeviceTerminalMetadata {
  protocolVersion: 1;
  terminalId: string;
  terminalType: "web";
  platform: "browser";
  clientVersion?: string;
  capabilities?: string[];
}

const WEB_TERMINAL_ID_PATTERN =
  /^guifen-web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ALLOWED_TERMINAL_CAPABILITIES = new Set([
  "dialogue", "audio.input", "audio.output", "camera.capture",
  "location.read", "motion.control"
]);

function validateTerminalMetadata(input: DeviceTerminalMetadata): DeviceTerminalMetadata {
  if (!input || input.protocolVersion !== 1 ||
      typeof input.terminalId !== "string" || input.terminalId.length > 96 ||
      !WEB_TERMINAL_ID_PATTERN.test(input.terminalId) ||
      input.terminalType !== "web" || input.platform !== "browser") {
    throw new Error("DEVICE_PAIRING_REQUEST_INVALID");
  }
  if (input.clientVersion !== undefined &&
      (typeof input.clientVersion !== "string" ||
       input.clientVersion.length < 1 || input.clientVersion.length > 64 ||
       !/^[A-Za-z0-9._+-]+$/.test(input.clientVersion))) {
    throw new Error("DEVICE_PAIRING_REQUEST_INVALID");
  }
  const capabilities = input.capabilities ?? [];
  if (!Array.isArray(capabilities) || capabilities.length > 16 ||
      capabilities.some(value => typeof value !== "string" ||
        value.length < 1 || value.length > 40 ||
        !ALLOWED_TERMINAL_CAPABILITIES.has(value)) ||
      new Set(capabilities).size !== capabilities.length) {
    throw new Error("DEVICE_PAIRING_REQUEST_INVALID");
  }
  return { ...input, capabilities: [...capabilities] };
}

function withImmediateTransaction<T>(database: CoreDatabase, operation: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch { /* transaction already rolled back */ }
    throw error;
  }
}

const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
const DEVICE_TOKEN_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const DEFAULT_SCOPES: DeviceScope[] = ["dialogue:read", "dialogue:write"];
const VALID_SCOPES = new Set<DeviceScope>(["dialogue:read", "dialogue:write", "memory:read", "memory:write", "memory:delete"]);

function validateScopes(input: DeviceScope[]): DeviceScope[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > VALID_SCOPES.size ||
      input.some(scope => !VALID_SCOPES.has(scope)) ||
      new Set(input).size !== input.length ||
      !input.includes("dialogue:read") || !input.includes("dialogue:write") ||
      ((input.includes("memory:write") || input.includes("memory:delete")) && !input.includes("memory:read"))) {
    throw new Error("DEVICE_SCOPES_INVALID");
  }
  return [...input];
}

function hashSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function validateDeviceName(value: string): string {
  const name = value.trim();
  if (name.length < 1 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error("DEVICE_NAME_INVALID");
  }
  return name;
}

function parseScopes(value: string): DeviceScope[] {
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new Error("DEVICE_SCOPES_CORRUPT"); }
  if (!Array.isArray(parsed) || parsed.some(scope => typeof scope !== "string" || !VALID_SCOPES.has(scope as DeviceScope)) ||
      !parsed.includes("dialogue:read") || !parsed.includes("dialogue:write") ||
      ((parsed.includes("memory:write") || parsed.includes("memory:delete")) && !parsed.includes("memory:read"))) {
    throw new Error("DEVICE_SCOPES_CORRUPT");
  }
  return [...new Set(parsed)] as DeviceScope[];
}

function toDeviceRecord(row: DeviceTokenRow): DeviceRecord {
  return {
    id: row.id,
    principalId: row.principal_id,
    deviceName: row.device_name,
    scopes: parseScopes(row.scopes_json),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at
  };
}

export class DeviceService {
  constructor(private readonly database: CoreDatabase) {}

  provisionPrincipal(actor: DeviceActor): string {
    if (actor.actorType !== "user" || !actor.actorId) throw new Error("DEVICE_ADMIN_ACTOR_REQUIRED");
    const principalId = randomUUID();
    const now = new Date().toISOString();
    withImmediateTransaction(this.database, () => {
      this.database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run(principalId, now);
      this.database.prepare("INSERT INTO device_events (id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, NULL, 'principal_created', ?, ?, 'LOCAL_ADMIN_CREATED_PRINCIPAL', '{}', ?)")
        .run(randomUUID(), principalId, actor.actorType, actor.actorId, now);
    });
    return principalId;
  }

  createPairingCode(
    principalId: string,
    deviceNameInput: string,
    actor: DeviceActor,
    scopesInput: DeviceScope[] = DEFAULT_SCOPES
  ): {
    pairingCode: string;
    pairingCodeId: string;
    expiresAt: string;
  } {
    if (actor.actorType !== "user" || !actor.actorId) throw new Error("DEVICE_ADMIN_ACTOR_REQUIRED");
    const deviceName = validateDeviceName(deviceNameInput);
    const scopes = validateScopes(scopesInput);
    const pairingCode = randomBytes(24).toString("base64url");
    const pairingCodeId = randomUUID();
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + PAIRING_CODE_TTL_MS).toISOString();
    withImmediateTransaction(this.database, () => {
      this.database.prepare("INSERT INTO device_pairing_codes (id, principal_id, code_hash, device_name, scopes_json, created_at, expires_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(pairingCodeId, principalId, hashSecret(pairingCode), deviceName, JSON.stringify(scopes), createdAt, expiresAt, actor.actorId);
      this.database.prepare("INSERT INTO device_events (id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, NULL, 'pairing_code_created', ?, ?, 'LOCAL_ADMIN_CREATED_PAIRING_CODE', ?, ?)")
        .run(randomUUID(), principalId, actor.actorType, actor.actorId,
          JSON.stringify({ pairingCodeId, deviceName, scopes, expiresAt }), createdAt);
    });
    return { pairingCode, pairingCodeId, expiresAt };
  }

  consumePairingCode(
    pairingCodeInput: string,
    terminalMetadata?: DeviceTerminalMetadata
  ): {
    token: string;
    device: DeviceRecord;
  } {
    const pairingCode = pairingCodeInput.trim();
    if (!/^[A-Za-z0-9_-]{32}$/.test(pairingCode)) {
      throw new Error("DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED");
    }
    const codeHash = hashSecret(pairingCode);
    const terminal = terminalMetadata === undefined
      ? undefined
      : validateTerminalMetadata(terminalMetadata);

    return withImmediateTransaction(this.database, () => {
      // Obtain time only after BEGIN IMMEDIATE has acquired the write lock.
      const nowDate = new Date();
      const now = nowDate.toISOString();
      const row = this.database.prepare(
        "SELECT id, principal_id, device_name, expires_at, scopes_json FROM device_pairing_codes WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?"
      ).get(codeHash, now) as PairingCodeRow | undefined;
      if (!row) throw new Error("DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED");

      if (terminal) {
        const existing = this.database.prepare(
          "SELECT 1 AS found FROM device_tokens WHERE principal_id = ? AND terminal_id = ? AND revoked_at IS NULL AND expires_at > ? LIMIT 1"
        ).get(row.principal_id, terminal.terminalId, now);
        if (existing) throw new Error("DEVICE_TERMINAL_ALREADY_PAIRED");
      }

      const scopes = parseScopes(row.scopes_json);
      const used = this.database.prepare(
        "UPDATE device_pairing_codes SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?"
      ).run(now, row.id, now);
      if (used.changes !== 1) throw new Error("DEVICE_PAIRING_CODE_ALREADY_USED");

      const token = randomBytes(32).toString("base64url");
      const deviceId = randomUUID();
      const expiresAt = new Date(nowDate.getTime() + DEVICE_TOKEN_TTL_MS).toISOString();
      this.database.prepare(`
        INSERT INTO device_tokens (
          id, principal_id, device_name, token_hash, scopes_json, created_at, expires_at,
          terminal_id, protocol_version, terminal_type, platform, client_version, capabilities_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        deviceId, row.principal_id, row.device_name, hashSecret(token),
        JSON.stringify(scopes), now, expiresAt,
        terminal?.terminalId ?? null,
        terminal?.protocolVersion ?? null,
        terminal?.terminalType ?? null,
        terminal?.platform ?? null,
        terminal?.clientVersion ?? null,
        terminal ? JSON.stringify(terminal.capabilities ?? []) : null
      );
      const auditMetadata: Record<string, unknown> = { scopes };
      if (terminal) {
        auditMetadata.terminalId = terminal.terminalId;
        auditMetadata.protocolVersion = terminal.protocolVersion;
        auditMetadata.terminalType = terminal.terminalType;
        auditMetadata.platform = terminal.platform;
        auditMetadata.capabilities = terminal.capabilities ?? [];
      }
      this.database.prepare("INSERT INTO device_events (id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'paired', 'system', ?, 'ONE_TIME_PAIRING_CODE_CONSUMED', ?, ?)")
        .run(randomUUID(), row.principal_id, deviceId, deviceId, JSON.stringify(auditMetadata), now);
      const device = this.database.prepare("SELECT id, principal_id, device_name, scopes_json, created_at, last_used_at, expires_at, revoked_at FROM device_tokens WHERE id = ?")
        .get(deviceId) as DeviceTokenRow;
      return { token, device: toDeviceRecord(device) };
    });
  }

  authenticateToken(tokenInput: string): AuthenticatedDevice | null {
    if (!/^[A-Za-z0-9_-]{43}$/.test(tokenInput)) return null;
    return withImmediateTransaction(this.database, () => {
      const now = new Date().toISOString();
      const row = this.database.prepare("SELECT id, principal_id, device_name, scopes_json, created_at, last_used_at, expires_at, revoked_at FROM device_tokens WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?")
        .get(hashSecret(tokenInput), now) as DeviceTokenRow | undefined;
      if (!row) return null;
      const device = toDeviceRecord(row);
      if (device.scopes.length === 0) {
        throw new Error("DEVICE_SCOPES_CORRUPT");
      }
      if (!row.last_used_at || Date.parse(row.last_used_at) < Date.now() - 60_000) {
        this.database.prepare("UPDATE device_tokens SET last_used_at = ? WHERE id = ? AND revoked_at IS NULL")
          .run(now, row.id);
        device.lastUsedAt = now;
      }
      return device;
    });
  }

  listDevices(principalId: string): DeviceRecord[] {
    const rows = this.database.prepare("SELECT id, principal_id, device_name, scopes_json, created_at, last_used_at, expires_at, revoked_at FROM device_tokens WHERE principal_id = ? ORDER BY created_at DESC, id")
      .all(principalId) as DeviceTokenRow[];
    return rows.map(toDeviceRecord);
  }

  revokeDevice(principalId: string, deviceId: string, actor: DeviceActor): void {
    if (actor.actorType !== "user" || !actor.actorId) throw new Error("DEVICE_ADMIN_ACTOR_REQUIRED");
    const now = new Date().toISOString();
    withImmediateTransaction(this.database, () => {
      const result = this.database.prepare("UPDATE device_tokens SET revoked_at = ? WHERE principal_id = ? AND id = ? AND revoked_at IS NULL")
        .run(now, principalId, deviceId);
      if (result.changes !== 1) throw new Error("DEVICE_NOT_FOUND_OR_ALREADY_REVOKED");
      this.database.prepare("INSERT INTO device_events (id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'revoked', ?, ?, 'LOCAL_ADMIN_REVOKED_DEVICE', '{}', ?)")
        .run(randomUUID(), principalId, deviceId, actor.actorType, actor.actorId, now);
    });
  }

  revokeAuthenticatedDevice(device: AuthenticatedDevice): void {
    const now = new Date().toISOString();
    withImmediateTransaction(this.database, () => {
      const result = this.database.prepare("UPDATE device_tokens SET revoked_at = ? WHERE principal_id = ? AND id = ? AND revoked_at IS NULL")
        .run(now, device.principalId, device.id);
      if (result.changes !== 1) throw new Error("DEVICE_NOT_FOUND_OR_ALREADY_REVOKED");
      this.database.prepare("INSERT INTO device_events (id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'revoked', 'device', ?, 'DEVICE_LOGGED_OUT', '{}', ?)")
        .run(randomUUID(), device.principalId, device.id, device.id, now);
    });
  }
}
