import type { FastifyInstance } from "fastify";
import type { MemoryReflectionService } from "../memory/memory-reflection.service.js";

export function registerAdminMemoryReflectionRoutes(app: FastifyInstance, reflection: MemoryReflectionService): void {
  app.get<{ Querystring: { principalId: string } }>("/admin/api/reflection/settings", {
    schema: { querystring: { type: "object", required: ["principalId"], additionalProperties: false,
      properties: { principalId: { type: "string", minLength: 1, maxLength: 128 } } } }
  }, async (request, reply) => {
    try { return { settings: reflection.getSettings(request.query.principalId) }; }
    catch (error) {
      if (error instanceof Error && error.message === "MEMORY_REFLECTION_PRINCIPAL_NOT_FOUND") {
        return reply.code(404).send({ error: error.message });
      }
      throw error;
    }
  });

  app.put<{ Body: {
    principalId: string; enabled?: boolean; paused?: boolean; intervalTurns?: number;
    maxCandidates?: number; maxInputChars?: number; dailyTokenBudget?: number;
  } }>("/admin/api/reflection/settings", {
    schema: { body: { type: "object", required: ["principalId"], additionalProperties: false,
      properties: {
        principalId: { type: "string", minLength: 1, maxLength: 128 },
        enabled: { type: "boolean" }, paused: { type: "boolean" },
        intervalTurns: { type: "integer", minimum: 5, maximum: 500 },
        maxCandidates: { type: "integer", minimum: 1, maximum: 5 },
        maxInputChars: { type: "integer", minimum: 1000, maximum: 12000 },
        dailyTokenBudget: { type: "integer", minimum: 1024, maximum: 50000 }
      }
    } }
  }, async (request, reply) => {
    try { return { settings: reflection.updateSettings({ ...request.body, actorId: "lan-admin" }) }; }
    catch (error) {
      if (error instanceof Error && error.message === "MEMORY_REFLECTION_PRINCIPAL_NOT_FOUND") return reply.code(404).send({ error: error.message });
      if (error instanceof Error && error.message === "MEMORY_REFLECTION_SETTINGS_INVALID") return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.post<{ Body: { principalId: string; conversationId: string; startSequence?: number; endSequence?: number } }>(
    "/admin/api/reflection/run", {
      schema: { body: { type: "object", required: ["principalId", "conversationId"], additionalProperties: false,
        properties: {
          principalId: { type: "string", minLength: 1, maxLength: 128 },
          conversationId: { type: "string", minLength: 1, maxLength: 128 },
          startSequence: { type: "integer", minimum: 1 }, endSequence: { type: "integer", minimum: 1 }
        }
      } }
    }, async (request, reply) => {
      try {
        const run = reflection.enqueueManual({ ...request.body, actorId: "lan-admin" });
        return reply.code(202).send({ run });
      } catch (error) {
        if (error instanceof Error && [
          "MEMORY_REFLECTION_CONVERSATION_NOT_FOUND", "MEMORY_REFLECTION_NO_COMPLETED_USER_MESSAGES",
          "MEMORY_REFLECTION_PRINCIPAL_NOT_FOUND"
        ].includes(error.message)) return reply.code(404).send({ error: error.message });
        if (error instanceof Error && error.message === "MEMORY_REFLECTION_PAUSED") return reply.code(409).send({ error: error.message });
        if (error instanceof Error && error.message === "MEMORY_REFLECTION_RANGE_INVALID") return reply.code(400).send({ error: error.message });
        throw error;
      }
    }
  );

  app.get<{ Querystring: { principalId: string; limit?: number } }>("/admin/api/reflection/runs", {
    schema: { querystring: { type: "object", required: ["principalId"], additionalProperties: false,
      properties: {
        principalId: { type: "string", minLength: 1, maxLength: 128 },
        limit: { type: "integer", minimum: 1, maximum: 100 }
      }
    } }
  }, async request => ({
    runs: reflection.listRuns(request.query.principalId, request.query.limit ?? 20)
  }));

  app.get<{ Params: { runId: string }; Querystring: { principalId: string } }>("/admin/api/reflection/runs/:runId", {
    schema: {
      params: { type: "object", required: ["runId"], additionalProperties: false,
        properties: { runId: { type: "string", minLength: 1, maxLength: 128 } } },
      querystring: { type: "object", required: ["principalId"], additionalProperties: false,
        properties: { principalId: { type: "string", minLength: 1, maxLength: 128 } } }
    }
  }, async (request, reply) => {
    const details = reflection.getRunDetails(request.query.principalId, request.params.runId);
    return details ? { details } : reply.code(404).send({ error: "MEMORY_REFLECTION_RUN_NOT_FOUND" });
  });

  app.post<{ Params: { runId: string }; Body: { principalId: string } }>("/admin/api/reflection/runs/:runId/resume", {
    schema: {
      params: { type: "object", required: ["runId"], additionalProperties: false,
        properties: { runId: { type: "string", minLength: 1, maxLength: 128 } } },
      body: { type: "object", required: ["principalId"], additionalProperties: false,
        properties: { principalId: { type: "string", minLength: 1, maxLength: 128 } } }
    }
  }, async (request, reply) => {
    try { return { run: reflection.resumeRun(request.body.principalId, request.params.runId, "lan-admin") }; }
    catch (error) {
      if (error instanceof Error && [
        "MEMORY_REFLECTION_RUN_NOT_RESUMABLE", "MEMORY_REFLECTION_RUN_ALREADY_CONSUMED_BUDGET"
      ].includes(error.message)) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });
}
