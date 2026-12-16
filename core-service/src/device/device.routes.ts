import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseCookie, stringifySetCookie } from "cookie";
import { DeviceService, type AuthenticatedDevice, type DeviceScope, type DeviceTerminalMetadata } from "./device.service.js";

const DEVICE_COOKIE_NAME = "__Secure-guifen_core";
const DEVICE_COOKIE_PATH = "/core/";
const DEVICE_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
const PAIRING_WINDOW_MS = 5 * 60 * 1000;
const PAIRING_MAX_ATTEMPTS = 20;
const PAIRING_MAX_TRACKED_CLIENTS = 1024;

interface PairingBody {
  pairingCode: string;
  deviceName?: string;
  protocolVersion?: number;
  terminalId?: string;
  terminalType?: string;
  platform?: string;
  clientVersion?: string;
  capabilities?: string[];
}

interface PairingRateEntry {
  windowStartedAt: number;
  attempts: number;
}

class PairingRateLimiter {
  private readonly entries = new Map<string, PairingRateEntry>();

  consume(key: string, now = Date.now()): boolean {
    const current = this.entries.get(key);
    if (!current || now - current.windowStartedAt >= PAIRING_WINDOW_MS) {
      this.prune(now);
      if (this.entries.size >= PAIRING_MAX_TRACKED_CLIENTS) return false;
      this.entries.set(key, { windowStartedAt: now, attempts: 1 });
      return true;
    }
    if (current.attempts >= PAIRING_MAX_ATTEMPTS) return false;
    current.attempts += 1;
    return true;
  }

  private prune(now: number): void {
    if (this.entries.size < PAIRING_MAX_TRACKED_CLIENTS) return;
    for (const [key, entry] of this.entries) {
      if (now - entry.windowStartedAt >= PAIRING_WINDOW_MS) this.entries.delete(key);
    }
  }
}

function readDeviceToken(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (typeof header !== "string" || header.length > 8192) return null;
  const matching = header.split(";").filter(part => {
    const separator = part.indexOf("=");
    return separator >= 0 && part.slice(0, separator).trim() === DEVICE_COOKIE_NAME;
  });
  if (matching.length !== 1) return null;
  const parsed = parseCookie(header);
  const token = parsed[DEVICE_COOKIE_NAME];
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function authenticateDeviceRequest(
  request: FastifyRequest,
  deviceService: DeviceService
): AuthenticatedDevice | null {
  const token = readDeviceToken(request);
  return token ? deviceService.authenticateToken(token) : null;
}

export function deviceHasScope(device: AuthenticatedDevice, scope: DeviceScope): boolean {
  return device.scopes.includes(scope);
}

export function requestHasAllowedOrigin(
  request: FastifyRequest,
  allowedOrigin: string | undefined
): boolean {
  return hasAllowedOrigin(request, allowedOrigin);
}

function setDeviceCookie(reply: FastifyReply, token: string): void {
  const value = stringifySetCookie({
    name: DEVICE_COOKIE_NAME,
    value: token,
    path: DEVICE_COOKIE_PATH,
    maxAge: DEVICE_TOKEN_TTL_SECONDS,
    httpOnly: true,
    secure: true,
    sameSite: "strict"
  });
  reply.header("set-cookie", value);
}

function clearDeviceCookie(reply: FastifyReply): void {
  reply.header("set-cookie", stringifySetCookie({
    name: DEVICE_COOKIE_NAME,
    value: "",
    path: DEVICE_COOKIE_PATH,
    maxAge: 0,
    expires: new Date(0),
    httpOnly: true,
    secure: true,
    sameSite: "strict"
  }));
}

export function isValidAllowedOrigin(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.origin === value &&
      !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function hasAllowedOrigin(request: FastifyRequest, allowedOrigin: string | undefined): boolean {
  return isValidAllowedOrigin(allowedOrigin) &&
    typeof request.headers.origin === "string" &&
    request.headers.origin === allowedOrigin;
}

function publicDevice(device: {
  id: string;
  deviceName: string;
  scopes: DeviceScope[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
}) {
  return {
    id: device.id,
    deviceName: device.deviceName,
    scopes: device.scopes,
    createdAt: device.createdAt,
    lastUsedAt: device.lastUsedAt,
    expiresAt: device.expiresAt
  };
}

export function registerDeviceRoutes(
  app: FastifyInstance,
  options: { deviceService: DeviceService; allowedOrigin?: string }
): void {
  const limiter = new PairingRateLimiter();

  app.get("/core/v1/connectivity", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return { service: "guifen-core", status: "reachable", apiVersion: 1 };
  });

  app.post<{ Body: PairingBody }>("/core/v1/pair", {
    bodyLimit: 4096,
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["pairingCode"],
        properties: {
          pairingCode: { type: "string", pattern: "^[A-Za-z0-9_-]{32}$" },
          // Accepted only for old clients; the service always uses the
          // administrator-owned name stored in the pairing code.
          deviceName: { type: "string", minLength: 1, maxLength: 80 },
          protocolVersion: { type: "integer" },
          terminalId: { type: "string", minLength: 1, maxLength: 96 },
          terminalType: { type: "string", minLength: 1, maxLength: 32 },
          platform: { type: "string", minLength: 1, maxLength: 32 },
          clientVersion: { type: "string", minLength: 1, maxLength: 64, pattern: "^[A-Za-z0-9._+-]+$" },
          // Keep semantic capability validation in DeviceService so unknown,
          // duplicate, and over-limit declarations share one stable API error.
          capabilities: { type: "array" }
        }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!isValidAllowedOrigin(options.allowedOrigin)) {
      return reply.code(503).send({ error: "DEVICE_PAIRING_NOT_CONFIGURED" });
    }
    if (!hasAllowedOrigin(request, options.allowedOrigin)) {
      return reply.code(403).send({ error: "ORIGIN_NOT_ALLOWED" });
    }
    if (!limiter.consume(request.ip)) {
      return reply.header("retry-after", "300").code(429).send({ error: "DEVICE_PAIRING_RATE_LIMITED" });
    }
    const body = request.body;
    const hasTerminalMetadata = body.terminalId !== undefined ||
      body.terminalType !== undefined || body.platform !== undefined ||
      body.clientVersion !== undefined || body.capabilities !== undefined;
    let terminal: DeviceTerminalMetadata | undefined;
    if (body.protocolVersion === undefined) {
      if (hasTerminalMetadata) {
        return reply.code(400).send({ error: "DEVICE_PAIRING_REQUEST_INVALID" });
      }
    } else if (body.protocolVersion !== 1) {
      return reply.code(400).send({ error: "DEVICE_PROTOCOL_VERSION_UNSUPPORTED" });
    } else {
      if (typeof body.terminalId !== "string" ||
          typeof body.terminalType !== "string" ||
          typeof body.platform !== "string") {
        return reply.code(400).send({ error: "DEVICE_PAIRING_REQUEST_INVALID" });
      }
      terminal = {
        protocolVersion: 1,
        terminalId: body.terminalId,
        terminalType: body.terminalType as "web",
        platform: body.platform as "browser",
        ...(body.clientVersion === undefined ? {} : { clientVersion: body.clientVersion }),
        ...(body.capabilities === undefined ? {} : { capabilities: body.capabilities })
      };
    }
    try {
      const paired = options.deviceService.consumePairingCode(body.pairingCode, terminal);
      setDeviceCookie(reply, paired.token);
      return reply.code(201).send({ device: publicDevice(paired.device) });
    } catch (error) {
      if (error instanceof Error && error.message === "DEVICE_PAIRING_REQUEST_INVALID") {
        return reply.code(400).send({ error: "DEVICE_PAIRING_REQUEST_INVALID" });
      }
      if (error instanceof Error && error.message === "DEVICE_TERMINAL_ALREADY_PAIRED") {
        return reply.code(409).send({ error: "DEVICE_TERMINAL_ALREADY_PAIRED" });
      }
      if (error instanceof Error &&
          (error.message === "DEVICE_PAIRING_CODE_INVALID_OR_EXPIRED" ||
           error.message === "DEVICE_PAIRING_CODE_ALREADY_USED")) {
        return reply.code(401).send({ error: "PAIRING_CODE_INVALID_OR_EXPIRED" });
      }
      return reply.code(503).send({ error: "DEVICE_PAIRING_UNAVAILABLE" });
    }
  });

  app.get("/core/v1/me", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = authenticateDeviceRequest(request, options.deviceService);
    if (!device) return reply.code(401).send({ error: "DEVICE_AUTH_REQUIRED" });
    return { device: publicDevice(device) };
  });

  app.post("/core/v1/logout", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!hasAllowedOrigin(request, options.allowedOrigin)) {
      return reply.code(isValidAllowedOrigin(options.allowedOrigin) ? 403 : 503).send({
        error: isValidAllowedOrigin(options.allowedOrigin) ? "ORIGIN_NOT_ALLOWED" : "DEVICE_PAIRING_NOT_CONFIGURED"
      });
    }
    const device = authenticateDeviceRequest(request, options.deviceService);
    if (device) {
      try {
        options.deviceService.revokeAuthenticatedDevice(device);
      } catch (error) {
        if (!(error instanceof Error) ||
            error.message !== "DEVICE_NOT_FOUND_OR_ALREADY_REVOKED") {
          return reply.code(503).send({ error: "DEVICE_LOGOUT_UNAVAILABLE" });
        }
      }
    }
    clearDeviceCookie(reply);
    return reply.code(204).send();
  });
}
