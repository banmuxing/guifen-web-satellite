import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { CognitionService } from "../cognition/cognition.service.js";
import { DeviceService } from "../device/device.service.js";
import {
  authenticateDeviceRequest,
  deviceHasScope,
  requestHasAllowedOrigin,
  isValidAllowedOrigin
} from "../device/device.routes.js";
import { DialogueService } from "./dialogue.service.js";
import type {
  ConversationRecord,
  DialogueMessageRecord,
  DialogueTurnRecord
} from "./dialogue.types.js";

const MAX_MESSAGE_LENGTH = 16_000;
const WRITE_WINDOW_MS = 60_000;
const MAX_WRITES_PER_DEVICE = 30;
const MAX_TRACKED_DEVICES = 2048;

interface CreateConversationBody {
  id?: string;
  title?: string | null;
}
interface SendMessageBody {
  requestId: string;
  content: string;
}
interface RenameConversationBody { title: string; }
interface DeliveryDispositionBody {
  action: "abandon_delivery";
  reason?: string | null;
}
interface ConversationListQuery {
  limit?: string;
  beforeUpdatedAt?: string;
}
interface HistoryQuery {
  limit?: string;
  beforeSequence?: string;
}
interface ConversationParams {
  conversationId: string;
}
interface TurnParams {
  turnId: string;
}

interface RateEntry {
  startedAt: number;
  count: number;
}

class DeviceWriteLimiter {
  private readonly entries = new Map<string, RateEntry>();

  consume(deviceId: string, now = Date.now()): boolean {
    const current = this.entries.get(deviceId);
    if (!current || now - current.startedAt >= WRITE_WINDOW_MS) {
      if (this.entries.size >= MAX_TRACKED_DEVICES) {
        for (const [id, entry] of this.entries) {
          if (now - entry.startedAt >= WRITE_WINDOW_MS) this.entries.delete(id);
        }
      }
      if (this.entries.size >= MAX_TRACKED_DEVICES) return false;
      this.entries.set(deviceId, { startedAt: now, count: 1 });
      return true;
    }
    if (current.count >= MAX_WRITES_PER_DEVICE) return false;
    current.count += 1;
    return true;
  }
}

function publicConversation(record: ConversationRecord) {
  return {
    id: record.id,
    title: record.title,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

function publicMessage(record: DialogueMessageRecord) {
  return {
    id: record.id,
    conversationId: record.conversationId,
    turnId: record.turnId,
    sequenceNo: record.sequenceNo,
    role: record.role,
    content: record.content,
    status: record.status,
    createdAt: record.createdAt
  };
}

function publicTurn(record: DialogueTurnRecord) {
  return {
    id: record.id,
    conversationId: record.conversationId,
    requestId: record.requestId,
    status: record.status,
    errorCode: record.errorCode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt
  };
}

function parseLimit(value: string | undefined, fallback: number, maximum: number): number | null {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d{0,2}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

function validTimestamp(value: string): boolean {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function mappedError(error: unknown): { status: number; code: string } {
  const code = error instanceof Error ? error.message : "";
  if (code === "DIALOGUE_CONVERSATION_NOT_FOUND" || code === "DIALOGUE_TURN_NOT_FOUND" || code === "COGNITION_TURN_NOT_FOUND") {
    return { status: 404, code: "DIALOGUE_RESOURCE_NOT_FOUND" };
  }
  if (code === "DIALOGUE_DISPOSITION_NOT_ALLOWED" || code === "DIALOGUE_CONVERSATION_ID_CONFLICT") return { status: 409, code };
  if (code === "DIALOGUE_INVALID_DISPOSITION_REASON" || code === "DIALOGUE_INVALID_DISPOSITION_ACTOR") return { status: 422, code };
  if (code === "DIALOGUE_CONVERSATION_ARCHIVED" ||
      code === "DIALOGUE_IDEMPOTENCY_CONFLICT" ||
      code === "COGNITION_ACTIVE_IDENTITY_REQUIRED") {
    return {
      status: 409,
      code: code === "COGNITION_ACTIVE_IDENTITY_REQUIRED" ? "IDENTITY_NOT_ACTIVE" : code
    };
  }
  if (code === "DIALOGUE_INVALID_REQUEST_ID" ||
      code === "DIALOGUE_INVALID_MESSAGE_CONTENT" ||
      code === "DIALOGUE_INVALID_CONVERSATION_TITLE") {
    return { status: 422, code };
  }
  return { status: 503, code: "CORE_REQUEST_UNAVAILABLE" };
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
  scope: "dialogue:read" | "dialogue:write"
) {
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

export function registerDialogueRoutes(
  app: FastifyInstance,
  options: {
    devices: DeviceService;
    dialogue: DialogueService;
    cognition: CognitionService;
    allowedOrigin?: string;
    buildCommitSha?: string;
  }
): void {
  const writeLimiter = new DeviceWriteLimiter();

  app.get("/core/v1/capabilities", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "dialogue:read");
    if (!device) return;
    return {
      apiVersion: 1,
      build: { commitSha: options.buildCommitSha ?? "unknown" },
      backendProtocol: {
        mode: "request-id",
        protocolVersion: 1,
        idempotency: true,
        statusQuery: true,
        eventResume: false
      },
      statusSemantics: {
        notFound: "unknown",
        indeterminate: "unknown",
        completedIncludesAssistantMessage: true
      }
    };
  });

  app.get<{ Querystring: ConversationListQuery }>("/core/v1/conversations", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "dialogue:read");
    if (!device) return;
    const limit = parseLimit(request.query.limit, 50, 100);
    if (limit === null) return reply.code(422).send({ error: "DIALOGUE_INVALID_LIMIT" });
    if (request.query.beforeUpdatedAt && !validTimestamp(request.query.beforeUpdatedAt)) {
      return reply.code(422).send({ error: "DIALOGUE_INVALID_CURSOR" });
    }
    try {
      const conversations = options.dialogue.listConversations(
        device.principalId,
        limit,
        request.query.beforeUpdatedAt
      );
      return { conversations: conversations.map(publicConversation) };
    } catch (error) {
      const mapped = mappedError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.post<{ Body: CreateConversationBody }>("/core/v1/conversations", {
    bodyLimit: 4096,
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string", format: "uuid" },
          title: { anyOf: [{ type: "string", maxLength: 200 }, { type: "null" }] }
        }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!requireOrigin(request, reply, options.allowedOrigin)) return;
    const device = requireDevice(request, reply, options.devices, "dialogue:write");
    if (!device) return;
    if (!writeLimiter.consume(device.id)) {
      return reply.header("retry-after", "60").code(429).send({ error: "DEVICE_WRITE_RATE_LIMITED" });
    }
    try {
      const conversation = options.dialogue.createConversation(device.principalId, request.body?.title ?? null, request.body?.id);
      return reply.code(201).send({ conversation: publicConversation(conversation) });
    } catch (error) {
      const mapped = mappedError(error);
      return reply.code(mapped.status).send({ error: mapped.code });
    }
  });

  app.patch<{ Params: ConversationParams; Body: RenameConversationBody }>(
    "/core/v1/conversations/:conversationId/title",
    { bodyLimit: 4096, schema: {
      params: { type: "object", required: ["conversationId"], properties: { conversationId: { type: "string", format: "uuid" } } },
      body: { type: "object", additionalProperties: false, required: ["title"], properties: { title: { type: "string", minLength: 1, maxLength: 320 } } }
    } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (!requireOrigin(request, reply, options.allowedOrigin)) return;
      const device = requireDevice(request, reply, options.devices, "dialogue:write");
      if (!device) return;
      if (!writeLimiter.consume(device.id)) return reply.header("retry-after", "60").code(429).send({ error: "DEVICE_WRITE_RATE_LIMITED" });
      try {
        const conversation = options.dialogue.renameConversation(device.principalId, request.params.conversationId, request.body.title);
        return { conversation: publicConversation(conversation) };
      } catch (error) { const mapped = mappedError(error); return reply.code(mapped.status).send({ error: mapped.code }); }
    }
  );

  app.get<{ Params: ConversationParams; Querystring: HistoryQuery }>(
    "/core/v1/conversations/:conversationId/messages",
    {
      schema: {
        params: {
          type: "object",
          required: ["conversationId"],
          properties: { conversationId: { type: "string", format: "uuid" } }
        }
      }
    },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      const device = requireDevice(request, reply, options.devices, "dialogue:read");
      if (!device) return;
      const limit = parseLimit(request.query.limit, 100, 200);
      if (limit === null) return reply.code(422).send({ error: "DIALOGUE_INVALID_LIMIT" });
      let beforeSequence: number | undefined;
      if (request.query.beforeSequence !== undefined) {
        if (!/^[1-9]\d{0,8}$/.test(request.query.beforeSequence)) {
          return reply.code(422).send({ error: "DIALOGUE_INVALID_CURSOR" });
        }
        beforeSequence = Number(request.query.beforeSequence);
        if (!Number.isSafeInteger(beforeSequence)) {
          return reply.code(422).send({ error: "DIALOGUE_INVALID_CURSOR" });
        }
      }
      try {
        const messages = options.dialogue.getHistory(
          device.principalId,
          request.params.conversationId,
          limit,
          beforeSequence
        );
        return { messages: messages.map(publicMessage) };
      } catch (error) {
        const mapped = mappedError(error);
        return reply.code(mapped.status).send({ error: mapped.code });
      }
    }
  );

  app.post<{ Params: ConversationParams; Body: SendMessageBody }>(
    "/core/v1/conversations/:conversationId/messages",
    {
      bodyLimit: 64 * 1024,
      schema: {
        params: {
          type: "object",
          required: ["conversationId"],
          properties: { conversationId: { type: "string", format: "uuid" } }
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["requestId", "content"],
          properties: {
            requestId: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" },
            content: { type: "string", minLength: 1, maxLength: MAX_MESSAGE_LENGTH }
          }
        }
      }
    },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (!requireOrigin(request, reply, options.allowedOrigin)) return;
      const device = requireDevice(request, reply, options.devices, "dialogue:write");
      if (!device) return;
      if (!writeLimiter.consume(device.id)) {
        return reply.header("retry-after", "60").code(429).send({ error: "DEVICE_WRITE_RATE_LIMITED" });
      }
      try {
        const result = await options.cognition.respond({
          principalId: device.principalId,
          conversationId: request.params.conversationId,
          requestId: request.body.requestId,
          content: request.body.content
        });
        const response = {
          turn: publicTurn(result.turn),
          assistantMessage: result.assistantMessage ? publicMessage(result.assistantMessage) : null
        };
        const pending = result.status === "accepted" ||
          result.status === "processing" ||
          result.status === "indeterminate";
        return reply.code(pending ? 202 : 200).send(response);
      } catch (error) {
        const mapped = mappedError(error);
        return reply.code(mapped.status).send({ error: mapped.code });
      }
    }
  );

  app.get<{ Params: { requestId: string } }>("/core/v1/requests/:requestId", {
    schema: {
      params: {
        type: "object",
        required: ["requestId"],
        properties: { requestId: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" } }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "dialogue:read");
    if (!device) return;
    const turn = options.dialogue.getTurnByRequestId(device.principalId, request.params.requestId);
    if (!turn) return reply.code(404).send({ error: "DIALOGUE_RESOURCE_NOT_FOUND" });
    const assistantMessage = turn.status === "completed" && turn.assistantMessageId
      ? options.dialogue.getMessage(device.principalId, turn.assistantMessageId)
      : null;
    if (turn.status === "completed" && !assistantMessage) {
      return reply.code(503).send({ error: "DIALOGUE_RECOVERY_RECORD_UNAVAILABLE" });
    }
    const userMessage = turn.userMessageId
      ? options.dialogue.getMessage(device.principalId, turn.userMessageId)
      : null;
    if (!userMessage) {
      return reply.code(503).send({ error: "DIALOGUE_RECOVERY_RECORD_UNAVAILABLE" });
    }
    const deliveryDisposition = options.dialogue.getDeliveryDisposition(device.principalId, turn.id);
    return {
      turn: publicTurn(turn),
      userMessage: publicMessage(userMessage),
      assistantMessage: assistantMessage ? publicMessage(assistantMessage) : null,
      deliveryDisposition: deliveryDisposition ? {
        id: deliveryDisposition.id,
        turnId: deliveryDisposition.turnId,
        action: deliveryDisposition.action,
        reason: deliveryDisposition.reason,
        createdAt: deliveryDisposition.createdAt
      } : null
    };
  });

  app.get<{ Params: { requestId: string } }>("/core/v1/requests/:requestId/evidence", {
    schema: {
      params: {
        type: "object",
        required: ["requestId"],
        properties: { requestId: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" } }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "dialogue:read");
    if (!device) return;
    const evidence = options.cognition.getRequestEvidence(device.principalId, request.params.requestId);
    if (!evidence) return reply.code(404).send({ error: "DIALOGUE_RESOURCE_NOT_FOUND" });
    return {
      evidenceVersion: 1,
      ...evidence,
      provenance: {
        modelUsage: "core_model_invocations",
        researchExecutions: "core_research_tool_executions",
        billing: "unavailable_without_authoritative_provider_charge"
      }
    };
  });

  app.post<{ Params: { requestId: string }; Body: DeliveryDispositionBody }>(
    "/core/v1/requests/:requestId/disposition",
    {
      schema: {
        params: {
          type: "object",
          required: ["requestId"],
          properties: { requestId: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" } }
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["action"],
          properties: {
            action: { type: "string", enum: ["abandon_delivery"] },
            reason: { anyOf: [{ type: "string", maxLength: 500 }, { type: "null" }] }
          }
        }
      }
    },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (!requireOrigin(request, reply, options.allowedOrigin)) return;
      const device = requireDevice(request, reply, options.devices, "dialogue:write");
      if (!device) return;
      if (!writeLimiter.consume(device.id)) {
        return reply.header("retry-after", "60").code(429).send({ error: "DEVICE_WRITE_RATE_LIMITED" });
      }
      try {
        const disposition = options.dialogue.abandonDelivery(
          device.principalId, request.params.requestId, device.id, request.body.reason ?? null
        );
        return {
          deliveryDisposition: {
            id: disposition.id,
            turnId: disposition.turnId,
            action: disposition.action,
            reason: disposition.reason,
            createdAt: disposition.createdAt
          },
          semantics: {
            turnStatusChanged: false,
            executionCancelled: false,
            requestResubmitted: false
          }
        };
      } catch (error) {
        const mapped = mappedError(error);
        return reply.code(mapped.status).send({ error: mapped.code });
      }
    }
  );

  app.get<{ Querystring: {
    limit?: string;
    after?: string;
    snapshot?: string;
  } }>("/core/v1/turns", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "dialogue:read");
    if (!device) return;
    const limit = parseLimit(request.query.limit, 100, 100);
    if (limit === null) return reply.code(422).send({ error: "DIALOGUE_INVALID_LIMIT" });

    const parseRowId = (value: string | undefined): number | undefined => {
      if (value === undefined) return undefined;
      if (!/^[1-9]\d{0,15}$/.test(value)) return Number.NaN;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
    };
    const afterRowId = parseRowId(request.query.after);
    const snapshotRowId = parseRowId(request.query.snapshot);
    if (Number.isNaN(afterRowId) || Number.isNaN(snapshotRowId) ||
        (afterRowId !== undefined && snapshotRowId === undefined)) {
      return reply.code(422).send({ error: "DIALOGUE_INVALID_CURSOR" });
    }

    const page = options.dialogue.listPendingTurnsPage(
      device.principalId, limit, afterRowId, snapshotRowId
    );
    const pending = page.turns.map((turn) => {
      const userMessage = turn.userMessageId
        ? options.dialogue.getMessage(device.principalId, turn.userMessageId)
        : null;
      if (!userMessage) throw new Error("DIALOGUE_RECOVERY_RECORD_UNAVAILABLE");
      return { turn: publicTurn(turn), userMessage: publicMessage(userMessage) };
    });
    return {
      turns: pending,
      snapshot: page.snapshotRowId,
      nextCursor: page.nextCursor
    };
  });

  app.get<{ Params: TurnParams }>("/core/v1/turns/:turnId", {
    schema: {
      params: {
        type: "object",
        required: ["turnId"],
        properties: { turnId: { type: "string", format: "uuid" } }
      }
    }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const device = requireDevice(request, reply, options.devices, "dialogue:read");
    if (!device) return;
    const turn = options.dialogue.getTurn(device.principalId, request.params.turnId);
    if (!turn) return reply.code(404).send({ error: "DIALOGUE_RESOURCE_NOT_FOUND" });
    return { turn: publicTurn(turn) };
  });
}
