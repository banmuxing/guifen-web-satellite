import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { CoreDatabase } from "../database.js";
import { DeviceService, type DeviceScope } from "../device/device.service.js";
import { CORE_ADMIN_HTML } from "./admin-ui.js";
import { CORE_ADMIN_THEME } from "./admin-theme.js";
import type { MemoryDeletionLedger } from "../memory/memory.deletion-ledger.js";
import type { IdentityService } from "../identity/identity.service.js";
import type { MemoryRepository } from "../memory/memory.repository.js";
import { registerAdminGrowthRoutes } from "./admin-growth.routes.js";
import { registerAdminModelRoutes } from "./admin-model.routes.js";
import { registerAdminModelUsageRoutes } from "./admin-model-usage.routes.js";
import { registerAdminModelInvocationRoutes } from "./admin-model-invocations.routes.js";
import { registerAdminTaskPlanRoutes } from "./admin-task-plans.routes.js";
import { registerAdminMemoryReflectionRoutes } from "./admin-memory-reflection.routes.js";
import type { MemoryReflectionService } from "../memory/memory-reflection.service.js";
import type { TaskPlanRepository } from "../planning/task-plan.repository.js";
import type { ModelCredentialRepository } from "../model/model-credential.repository.js";
import type { ModelRuntimeSettingsRepository } from "../model/model-runtime-settings.repository.js";
import type { ModelService } from "../model/model.service.js";
import type { ModelRuntimeConfig } from "../model/runtime-config.js";
import type { FetchLike } from "../model/deepseek.adapter.js";
import type { ModelBudgetRepository } from "../model/model-budget.repository.js";
import type { ModelBudgetGuard } from "../model/model-budget.guard.js";
import type { ModelRoutingRepository } from "../model/model-routing.repository.js";

const COOKIE = "guifen_core_admin";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessions = new Map<string, number>();
const loginAttempts = new Map<string, { since: number; count: number }>();
const DEFAULT_ADMIN_CIDRS = ["192.168.0.0/24", "10.100.0.0/24", "127.0.0.0/8"];
const ADMIN_CIDRS = (process.env.CORE_ADMIN_ALLOWED_CIDRS ?? DEFAULT_ADMIN_CIDRS.join(","))
  .split(",").map(value => value.trim()).filter(Boolean);

function ipv4Number(value: string): number | null {
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((result, part) => ((result << 8) | Number(part)) >>> 0, 0);
}

function isAllowedAdminAddress(input: string): boolean {
  const ip = input.toLowerCase().replace(/^::ffff:/, "");
  if (ip === "::1" || ip === "localhost") return true;
  const address = ipv4Number(ip);
  if (address === null) return false;
  return ADMIN_CIDRS.some(cidr => {
    const [networkText, prefixText] = cidr.split("/");
    const network = ipv4Number(networkText ?? "");
    const prefix = prefixText === undefined ? 32 : Number(prefixText);
    if (network === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return ((address & mask) >>> 0) === ((network & mask) >>> 0);
  });
}

function hasLocalAccess(request: FastifyRequest): boolean {
  return isAllowedAdminAddress(request.ip);
}

function hasSameOrigin(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (typeof origin !== "string" || typeof host !== "string") return false;
  try { return new URL(origin).origin === request.protocol + "://" + host; }
  catch { return false; }
}

function readCookie(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (typeof header !== "string" || header.length > 8192) return null;
  const matches = header.split(";").map(part => part.trim()).filter(part => part.startsWith(COOKIE + "="));
  if (matches.length !== 1) return null;
  const value = matches[0]!.slice(COOKIE.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function cookie(reply: FastifyReply, request: FastifyRequest, value: string, clear = false): void {
  const secure = request.protocol === "https";
  reply.header("set-cookie", [
    COOKIE + "=" + (clear ? "" : value),
    "Path=/admin",
    "HttpOnly",
    "SameSite=Strict",
    ...(secure ? ["Secure"] : []),
    clear ? "Max-Age=0" : "Max-Age=43200"
  ].join("; "));
}

function passwordHash(password: string, salt = randomBytes(16).toString("hex")): string {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return salt + ":" + hash;
}

function verifyPassword(password: string, encoded: string): boolean {
  const [salt, expectedHex] = encoded.split(":");
  if (!salt || !expectedHex || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(expectedHex)) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, expected);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function credentialExists(database: CoreDatabase): boolean {
  return Boolean(database.prepare("SELECT 1 AS found FROM core_admin_credentials WHERE singleton_id = 1").get());
}

function requireLocal(request: FastifyRequest, reply: FastifyReply): boolean {
  if (!hasLocalAccess(request)) {
    void reply.code(403).send({ error: "CORE_ADMIN_LAN_ONLY" });
    return false;
  }
  return true;
}

function requireOrigin(request: FastifyRequest, reply: FastifyReply): boolean {
  if (!hasSameOrigin(request)) {
    void reply.code(403).send({ error: "CORE_ADMIN_ORIGIN_REJECTED" });
    return false;
  }
  return true;
}

function authenticated(request: FastifyRequest, database: CoreDatabase): boolean {
  const token = readCookie(request);
  if (!token) return false;
  const key = hashToken(token);
  const expiresAt = sessions.get(key);
  if (!expiresAt || expiresAt <= Date.now()) {
    sessions.delete(key);
    return false;
  }
  return credentialExists(database);
}

function createSession(reply: FastifyReply, request: FastifyRequest): void {
  const now = Date.now();
  for (const [key, expiresAt] of sessions) {
    if (expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= 1000) {
    const oldest = sessions.keys().next().value as string | undefined;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  const token = randomBytes(32).toString("base64url");
  sessions.set(hashToken(token), now + SESSION_TTL_MS);
  cookie(reply, request, token);
}

function publicDevice(device: ReturnType<DeviceService["listDevices"]>[number]) {
  return {
    id: device.id, deviceName: device.deviceName, scopes: device.scopes,
    createdAt: device.createdAt, lastUsedAt: device.lastUsedAt,
    expiresAt: device.expiresAt, revokedAt: device.revokedAt
  };
}

export function registerAdminRoutes(
  app: FastifyInstance,
  options: { database: CoreDatabase; devices: DeviceService; deletionLedger: MemoryDeletionLedger; identity: IdentityService; memories: MemoryRepository; modelCredentials: ModelCredentialRepository; modelRuntimeSettings: ModelRuntimeSettingsRepository; modelService: ModelService; modelConfig: ModelRuntimeConfig; modelFetch?: FetchLike; modelBudgets: ModelBudgetRepository; modelBudgetGuard: ModelBudgetGuard; modelRouting: ModelRoutingRepository; taskPlans: TaskPlanRepository; memoryReflection?: MemoryReflectionService }
): void {
  const { database, devices, deletionLedger, identity, memories, modelCredentials, modelRuntimeSettings, modelService, modelConfig, modelFetch, modelBudgets, modelBudgetGuard, modelRouting, taskPlans, memoryReflection } = options;

  app.addHook("preHandler", async (request, reply) => {
    if (!request.url.startsWith("/admin/api/")) return;
    reply.header("cache-control", "no-store");
    if (!requireLocal(request, reply)) return reply;
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method) && !requireOrigin(request, reply)) return reply;
    if (["/admin/api/session", "/admin/api/setup", "/admin/api/login", "/admin/api/logout"].includes(request.url.split("?")[0]!)) return;
    if (!authenticated(request, database)) return reply.code(401).send({ error: "CORE_ADMIN_AUTH_REQUIRED" });
  });

  app.get("/", async (request, reply) => {
    if (!requireLocal(request, reply)) return;
    return reply.redirect("/admin", 302);
  });

  app.get("/admin", async (request, reply) => {
    if (!requireLocal(request, reply)) return;
    reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("content-security-policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return reply.type("text/html; charset=utf-8").send(CORE_ADMIN_HTML.replace("</style>", CORE_ADMIN_THEME + "</style>"));
  });
  app.get("/admin/", async (request, reply) => {
    if (!requireLocal(request, reply)) return;
    reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("content-security-policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return reply.type("text/html; charset=utf-8").send(CORE_ADMIN_HTML.replace("</style>", CORE_ADMIN_THEME + "</style>"));
  });

  app.get("/admin/api/session", async (request, reply) => {
    if (!requireLocal(request, reply)) return;
    reply.header("cache-control", "no-store");
    return { setupRequired: !credentialExists(database), authenticated: authenticated(request, database) };
  });

  app.post<{ Body: { password?: string } }>("/admin/api/setup", {
    schema: { body: { type: "object", additionalProperties: false, required: ["password"], properties: { password: { type: "string", minLength: 12, maxLength: 256 } } } }
  }, async (request, reply) => {
    if (!requireLocal(request, reply) || !requireOrigin(request, reply)) return;
    if (credentialExists(database)) return reply.code(409).send({ error: "CORE_ADMIN_ALREADY_INITIALIZED" });
    const password = request.body.password!;
    const now = new Date().toISOString();
    try {
      database.prepare("INSERT INTO core_admin_credentials (singleton_id, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?)")
        .run(passwordHash(password), now, now);
    } catch {
      return reply.code(409).send({ error: "CORE_ADMIN_ALREADY_INITIALIZED" });
    }
    createSession(reply, request);
    return { authenticated: true };
  });

  app.post<{ Body: { password?: string } }>("/admin/api/login", {
    schema: { body: { type: "object", additionalProperties: false, required: ["password"], properties: { password: { type: "string", minLength: 1, maxLength: 256 } } } }
  }, async (request, reply) => {
    if (!requireLocal(request, reply) || !requireOrigin(request, reply)) return;
    const key = request.ip;
    const now = Date.now();
    const attempts = loginAttempts.get(key);
    if (attempts && now - attempts.since < 5 * 60 * 1000 && attempts.count >= 8) {
      return reply.header("retry-after", "300").code(429).send({ error: "CORE_ADMIN_LOGIN_RATE_LIMITED" });
    }
    if (!credentialExists(database)) return reply.code(409).send({ error: "CORE_ADMIN_SETUP_REQUIRED" });
    const row = database.prepare("SELECT password_hash FROM core_admin_credentials WHERE singleton_id = 1").get() as { password_hash: string };
    if (!verifyPassword(request.body.password!, row.password_hash)) {
      if (!attempts || now - attempts.since >= 5 * 60 * 1000) loginAttempts.set(key, { since: now, count: 1 });
      else attempts.count += 1;
      return reply.code(401).send({ error: "CORE_ADMIN_PASSWORD_INVALID" });
    }
    loginAttempts.delete(key);
    createSession(reply, request);
    return { authenticated: true };
  });

  app.post("/admin/api/logout", async (request, reply) => {
    if (!requireLocal(request, reply) || !requireOrigin(request, reply)) return;
    const token = readCookie(request);
    if (token) sessions.delete(hashToken(token));
    cookie(reply, request, "", true);
    return reply.code(204).send();
  });

  app.get("/admin/api/overview", async () => {
    const health = {
      status: "ready",
      database: "ok",
      memoryLedger: "ok"
    };
    try {
      database.prepare("SELECT 1").get();
    } catch {
      health.status = "unavailable";
      health.database = "unavailable";
    }
    try { deletionLedger.assertReady(); } catch { health.status = "not_ready"; health.memoryLedger = "unavailable"; }
    const schema = database.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations").get() as { version: number };
    const principalCount = (database.prepare("SELECT COUNT(*) AS count FROM principals").get() as { count: number }).count;
    const deviceCount = (database.prepare("SELECT COUNT(*) AS count FROM device_tokens").get() as { count: number }).count;
    return { health, schemaVersion: schema.version, principalCount, deviceCount };
  });

  app.get("/admin/api/principals", async () => {
    const rows = database.prepare("SELECT id, created_at FROM principals ORDER BY created_at, id").all() as Array<{ id: string; created_at: string }>;
    return { principals: rows.map(row => ({ id: row.id, createdAt: row.created_at })) };
  });

  app.post("/admin/api/principals", async (_request, reply) => {
    const principalId = devices.provisionPrincipal({ actorType: "user", actorId: "lan-admin" });
    return reply.code(201).send({ principal: { id: principalId } });
  });

  app.get<{ Params: { principalId: string } }>("/admin/api/principals/:principalId/devices", async request => {
    return { devices: devices.listDevices(request.params.principalId).map(publicDevice) };
  });

  app.post<{ Params: { principalId: string }; Body: { deviceName?: string; scopes?: DeviceScope[] } }>("/admin/api/principals/:principalId/pairing-codes", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["deviceName", "scopes"],
        properties: {
          deviceName: { type: "string", minLength: 1, maxLength: 80 },
          scopes: { type: "array", minItems: 2, maxItems: 5, items: { type: "string", enum: ["dialogue:read", "dialogue:write", "memory:read", "memory:write", "memory:delete"] } }
        }
      }
    }
  }, async (request, reply) => {
    const exists = database.prepare("SELECT 1 AS found FROM principals WHERE id = ?").get(request.params.principalId);
    if (!exists) return reply.code(404).send({ error: "CORE_PRINCIPAL_NOT_FOUND" });
    try {
      const pairing = devices.createPairingCode(request.params.principalId, request.body.deviceName!, { actorType: "user", actorId: "lan-admin" }, request.body.scopes);
      return reply.code(201).send(pairing);
    } catch (error) {
      if (error instanceof Error && ["DEVICE_NAME_INVALID", "DEVICE_SCOPES_INVALID"].includes(error.message)) {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post<{ Params: { principalId: string; deviceId: string } }>("/admin/api/principals/:principalId/devices/:deviceId/revoke", async (request, reply) => {
    try {
      devices.revokeDevice(request.params.principalId, request.params.deviceId, { actorType: "user", actorId: "lan-admin" });
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof Error && error.message === "DEVICE_NOT_FOUND_OR_ALREADY_REVOKED") {
        return reply.code(404).send({ error: error.message });
      }
      throw error;
    }
  });

  app.get("/admin/api/events", async () => {
    const rows = database.prepare("SELECT id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, recorded_at FROM device_events ORDER BY recorded_at DESC, id DESC LIMIT 100")
      .all() as Array<{ id: string; principal_id: string; device_id: string | null; event_type: string; actor_type: string; actor_id: string | null; reason_code: string; recorded_at: string }>;
    return { events: rows.map(row => ({ id: row.id, principalId: row.principal_id, deviceId: row.device_id, eventType: row.event_type, actorType: row.actor_type, actorId: row.actor_id, reasonCode: row.reason_code, recordedAt: row.recorded_at })) };
  });

  registerAdminGrowthRoutes(app, { database, identity, memories, deletionLedger });
  registerAdminModelRoutes(app, { credentials: modelCredentials, settings: modelRuntimeSettings, modelService, modelConfig, modelFetch, budgets: modelBudgets, budgetGuard: modelBudgetGuard, routing: modelRouting });
  registerAdminModelInvocationRoutes(app, { database });
  registerAdminModelUsageRoutes(app, { database });
  registerAdminTaskPlanRoutes(app, taskPlans);
  if (memoryReflection) registerAdminMemoryReflectionRoutes(app, memoryReflection);
}
