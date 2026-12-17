import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { DeviceService, type AuthenticatedDevice, type DeviceScope } from "../device/device.service.js";
import {
  authenticateDeviceRequest,
  deviceHasScope,
  requestHasAllowedOrigin,
  isValidAllowedOrigin
} from "../device/device.routes.js";
import { MemoryRepository } from "./memory.repository.js";
import { MemoryService } from "./memory.service.js";
import type {
  CorrectMemoryInput,
  CreateMemoryInput,
  MemoryAction,
  MemoryActor,
  MemoryAuthorizationPort,
  MemorySensitivity,
  MemoryType
} from "./memory.types.js";

interface MemoryListQuery { limit?: string; }
interface MemorySearchQuery { q?: string; limit?: string; }
interface MemoryParams { memoryId: string; }
interface RememberBody {
  memoryType: MemoryType;
  sensitivity: Exclude<MemorySensitivity, "sensitive" | "secret">;
  content: string;
  importance?: number;
  sourceMessageId: string;
}
interface CorrectBody {
  content: string;
  importance?: number;
  sourceMessageId: string;
}

interface RateEntry { startedAt: number; count: number; }

class MemoryWriteLimiter {
  private readonly entries = new Map<string, RateEntry>();
  consume(deviceId: string, now = Date.now()): boolean {
    const current = this.entries.get(deviceId);
    if (!current || now - current.startedAt >= 60_000) {
      if (this.entries.size >= 2048) {
        for (const [id, entry] of this.entries) {
          if (now - entry.startedAt >= 60_000) this.entries.delete(id);
        }
      }
      if (this.entries.size >= 2048) return false;
      this.entries.set(deviceId, { startedAt: now, count: 1 });
      return true;
    }
    if (current.count >= 20) return false;
    current.count += 1;
    return true;
  }
}

function requireOrigin(
  request: FastifyRequest,
  reply: FastifyReply,
  allowedOrigin: string | undefined
): boolean {
  if (!isValidAllowedOrigin(allowedOrigin)) {
    reply.code(503).send({ error: "DEVICE_PAIRING_NOT_CONFIGURED" });
    return false;
  }
  if (!requestHasAllowedOrigin(request, allowedOrigin)) {
    reply.code(403).send({ error: "ORIGIN_NOT_ALLOWED" });
    return false;
  }
  return true;
}

function requireDevice(
  request: FastifyRequest,
  reply: FastifyReply,
  devices: DeviceService,
  scope: DeviceScope
): AuthenticatedDevice | null {
  const device = authenticateDeviceRequest(request, devices);
  if (!device) {
    reply.code(401).send({ error: "DEVICE_AUTH_REQUIRED" });
    return null;
  }
  if (!deviceHasScope(device, scope)) {
    reply.code(403).send({ error: "DEVICE_SCOPE_REQUIRED" });
    return null;
  }
  return device;
}

function createAuthorizedService(repository: MemoryRepository, device: AuthenticatedDevice): MemoryService {
  const authorization: MemoryAuthorizationPort = {
    authorize(principalId: string, action: MemoryAction): MemoryActor | null {
      if (principalId !== device.principalId) return null;
      const required = action === "read" || action === "search" ? "memory:read" : action === "delete" ? "memory:delete" : "memory:write";
      if (!device.scopes.includes(required)) return null;
      return { principalId, actorType: "user", actorId: device.id };
    }
  };
  return new MemoryService(repository, authorization);
}

function parseLimit(value: string | undefined, fallback: number, maximum: number): number | null {
  if (value === undefined) return fallback;
  if (!/^[1-9]\\d{0,2}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

function mapError(error: unknown): { status: number; code: string } {
  const code = error instanceof Error ? error.message : "";
  if (code === "MEMORY_NOT_FOUND") return { status: 404, code };
  if (code === "MEMORY_AUTHORIZATION_DENIED" ||
      code === "MEMORY_ACTOR_PRINCIPAL_MISMATCH" ||
      code === "MEMORY_USER_ACTOR_REQUIRED") return { status: 403, code: "MEMORY_FORBIDDEN" };
  if (code.startsWith("MEMORY_INVALID_") ||
      code === "MEMORY_SOURCE_NOT_FOUND_OR_NOT_OWNED" ||
      code === "MEMORY_SOURCE_SUPPRESSED" ||
      code === "MEMORY_SECRET_CANNOT_BE_STORED" ||
      code === "MEMORY_SENSITIVE_STORAGE_NOT_YET_SUPPORTED" ||
      code === "MEMORY_EXPLICIT_REMEMBER_SOURCE_REQUIRED" ||
      code === "MEMORY_EXPLICIT_REMEMBER_REQUIRES_REMEMBER_ACTION" ||
      code === "MEMORY_NOT_CONFIRMABLE" ||
      code === "MEMORY_NOT_CORRECTABLE" ||
      code === "MEMORY_NOT_RETRACTABLE" ||
      code === "MEMORY_CORRECTION_REQUIRES_USER_CORRECTION_SOURCE") {
    return { status: 422, code };
  }
  return { status: 503, code: "MEMORY_OPERATION_UNAVAILABLE" };
}

function publicMemory(memory: NonNullable<ReturnType<MemoryRepository["getMemory"]>>) {
  return {
    item: memory.item,
    currentVersion: memory.currentVersion,
    sources: memory.sources
  };
}

export function registerMemoryRoutes(
  app: FastifyInstance,
  options: {
    devices: DeviceService;
    repository: MemoryRepository;
    allowedOrigin?: string;
  }
): void {
  const limiter = new MemoryWriteLimiter();

  app.get<{ Querystring: MemoryListQuery }>("/core/v1/memories", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "memory:read");
    if (!device) return;
    const limit = parseLimit(request.query.limit, 50, 100);
    if (limit === null) return reply.code(422).send({ error: "MEMORY_INVALID_LIST_LIMIT" });
    try {
      const service = createAuthorizedService(options.repository, device);
      const records = service.listMemories(device.principalId, limit);
      const memories = records
        .map(record => service.getMemory(device.principalId, record.id))
        .filter((memory): memory is NonNullable<typeof memory> => memory !== null)
        .map(publicMemory);
      return { memories };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.get<{ Querystring: MemorySearchQuery }>("/core/v1/memories/search", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "memory:read");
    if (!device) return;
    const query = request.query.q ?? "";
    const limit = parseLimit(request.query.limit, 10, 50);
    if (limit === null) return reply.code(422).send({ error: "MEMORY_INVALID_SEARCH_LIMIT" });
    try {
      const service = createAuthorizedService(options.repository, device);
      const results = service.search(device.principalId, query, { limit });
      return { results: results.map(result => ({
        matchReason: result.matchReason,
        memory: publicMemory(result.memory)
      })) };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.get<{ Params: MemoryParams }>("/core/v1/memories/:memoryId", {
    schema: { params: { type: "object", required: ["memoryId"], properties: { memoryId: { type: "string", format: "uuid" } } } }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "memory:read");
    if (!device) return;
    try {
      const memory = createAuthorizedService(options.repository, device).getMemory(device.principalId, request.params.memoryId);
      if (!memory) return reply.code(404).send({ error: "MEMORY_NOT_FOUND" });
      return { memory: publicMemory(memory) };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.post<{ Body: RememberBody }>("/core/v1/memories", {
    bodyLimit: 32 * 1024,
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["memoryType", "sensitivity", "content", "sourceMessageId"],
        properties: {
          memoryType: { type: "string", enum: ["personal_fact", "preference", "relationship", "commitment", "project"] },
          sensitivity: { type: "string", enum: ["ordinary", "personal"] },
          content: { type: "string", minLength: 1, maxLength: 8000 },
          importance: { type: "integer", minimum: 0, maximum: 100 },
          sourceMessageId: { type: "string", format: "uuid" }
        }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!requireOrigin(request, reply, options.allowedOrigin)) return;
    const device = requireDevice(request, reply, options.devices, "memory:write");
    if (!device) return;
    if (!limiter.consume(device.id)) return reply.header("retry-after", "60").code(429).send({ error: "MEMORY_WRITE_RATE_LIMITED" });
    try {
      const now = new Date().toISOString();
      const input: CreateMemoryInput = {
        principalId: device.principalId,
        memoryType: request.body.memoryType,
        sensitivity: request.body.sensitivity,
        content: request.body.content,
        confidence: 1,
        importance: request.body.importance ?? 50,
        changeReason: "User explicitly requested this memory.",
        sources: [{
          sourceKind: "user_remember_request",
          sourceType: "dialogue_message",
          sourceRef: request.body.sourceMessageId,
          sourceCapturedAt: now,
          extractionMethod: "satellite-user-explicit-remember"
        }]
      };
      const memory = createAuthorizedService(options.repository, device).remember(input);
      return reply.code(201).send({ memory: publicMemory(memory) });
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.post<{ Params: MemoryParams }>("/core/v1/memories/:memoryId/confirm", {
    schema: { params: { type: "object", required: ["memoryId"], properties: { memoryId: { type: "string", format: "uuid" } } } }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!requireOrigin(request, reply, options.allowedOrigin)) return;
    const device = requireDevice(request, reply, options.devices, "memory:write");
    if (!device) return;
    if (!limiter.consume(device.id)) return reply.header("retry-after", "60").code(429).send({ error: "MEMORY_WRITE_RATE_LIMITED" });
    try {
      const memory = createAuthorizedService(options.repository, device).confirm(device.principalId, request.params.memoryId);
      return { memory: publicMemory(memory) };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.patch<{ Params: MemoryParams; Body: CorrectBody }>("/core/v1/memories/:memoryId", {
    bodyLimit: 32 * 1024,
    schema: {
      params: { type: "object", required: ["memoryId"], properties: { memoryId: { type: "string", format: "uuid" } } },
      body: {
        type: "object",
        additionalProperties: false,
        required: ["content", "sourceMessageId"],
        properties: {
          content: { type: "string", minLength: 1, maxLength: 8000 },
          importance: { type: "integer", minimum: 0, maximum: 100 },
          sourceMessageId: { type: "string", format: "uuid" }
        }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!requireOrigin(request, reply, options.allowedOrigin)) return;
    const device = requireDevice(request, reply, options.devices, "memory:write");
    if (!device) return;
    if (!limiter.consume(device.id)) return reply.header("retry-after", "60").code(429).send({ error: "MEMORY_WRITE_RATE_LIMITED" });
    try {
      const now = new Date().toISOString();
      const input: CorrectMemoryInput = {
        principalId: device.principalId,
        memoryId: request.params.memoryId,
        content: request.body.content,
        importance: request.body.importance,
        changeReason: "User explicitly corrected this memory.",
        sources: [{
          sourceKind: "user_correction",
          sourceType: "dialogue_message",
          sourceRef: request.body.sourceMessageId,
          sourceCapturedAt: now,
          extractionMethod: "satellite-user-memory-correction"
        }]
      };
      const memory = createAuthorizedService(options.repository, device).correct(input);
      return { memory: publicMemory(memory) };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.post<{ Params: MemoryParams }>("/core/v1/memories/:memoryId/retract", {
    schema: { params: { type: "object", required: ["memoryId"], properties: { memoryId: { type: "string", format: "uuid" } } } }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!requireOrigin(request, reply, options.allowedOrigin)) return;
    const device = requireDevice(request, reply, options.devices, "memory:write");
    if (!device) return;
    if (!limiter.consume(device.id)) return reply.header("retry-after", "60").code(429).send({ error: "MEMORY_WRITE_RATE_LIMITED" });
    try {
      const memory = createAuthorizedService(options.repository, device).retract(device.principalId, request.params.memoryId);
      return { memory };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.delete<{ Params: MemoryParams }>("/core/v1/memories/:memoryId", {
    schema: { params: { type: "object", required: ["memoryId"], properties: { memoryId: { type: "string", format: "uuid" } } } }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!requireOrigin(request, reply, options.allowedOrigin)) return;
    const device = requireDevice(request, reply, options.devices, "memory:delete");
    if (!device) return;
    if (!limiter.consume(device.id)) return reply.header("retry-after", "60").code(429).send({ error: "MEMORY_WRITE_RATE_LIMITED" });
    try {
      const result = createAuthorizedService(options.repository, device).delete(device.principalId, request.params.memoryId, "USER_REQUESTED_DELETE");
      return { result };
    } catch (error) {
      const mapped = mapError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });
}
