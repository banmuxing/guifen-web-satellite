import type { FastifyInstance } from "fastify";
import type { GrowthReflectionService } from "../growth/growth-reflection.service.js";
import { normalizeGrowthCode } from "../growth/growth-event.repository.js";

export function registerAdminGrowthReflectionRoutes(
  app: FastifyInstance,
  reflection: GrowthReflectionService
): void {
  app.post<{ Body: { principalId: string; confirmation: string } }>(
    "/admin/api/growth-reflection/run", {
      bodyLimit: 16 * 1024,
      schema: { body: { type: "object", additionalProperties: false,
        required: ["principalId", "confirmation"],
        properties: {
          principalId: { type: "string", minLength: 1, maxLength: 80 },
          confirmation: { type: "string", minLength: 1, maxLength: 160 }
        }
      } }
    }, async (request, reply) => {
      const expected = "RUN GROWTH REFLECTION " + request.body.principalId;
      if (request.body.confirmation !== expected) {
        return reply.code(400).send({
          error: "GROWTH_REFLECTION_CONFIRMATION_REQUIRED",
          requiredConfirmation: expected
        });
      }
      try {
        const result = await reflection.runManual(request.body.principalId, "lan-admin");
        return reply.code(200).send(result);
      } catch (error) {
        const code = error instanceof Error ? error.message : "GROWTH_REFLECTION_FAILED";
        if (code === "GROWTH_REFLECTION_PRINCIPAL_NOT_FOUND") return reply.code(404).send({ error: code });
        if (code.startsWith("GROWTH_REFLECTION_")) {
          return reply.code(409).send({ error: normalizeGrowthCode(code) });
        }
        return reply.code(502).send({ error: "GROWTH_REFLECTION_PROVIDER_FAILED" });
      }
    }
  );

  app.get<{ Querystring: { principalId: string; limit?: number } }>(
    "/admin/api/growth-reflection/runs", {
      schema: { querystring: { type: "object", additionalProperties: false,
        required: ["principalId"],
        properties: {
          principalId: { type: "string", minLength: 1, maxLength: 80 },
          limit: { type: "integer", minimum: 1, maximum: 100 }
        }
      } }
    }, async request => ({
      runs: reflection.listRuns(request.query.principalId, request.query.limit ?? 20)
    })
  );

  app.get<{ Params: { runId: string }; Querystring: { principalId: string } }>(
    "/admin/api/growth-reflection/runs/:runId", {
      schema: {
        params: { type: "object", additionalProperties: false, required: ["runId"],
          properties: { runId: { type: "string", minLength: 1, maxLength: 128 } } },
        querystring: { type: "object", additionalProperties: false, required: ["principalId"],
          properties: { principalId: { type: "string", minLength: 1, maxLength: 80 } } }
      }
    }, async (request, reply) => {
      const details = reflection.getRunDetails(request.query.principalId, request.params.runId);
      return details ? { details } : reply.code(404).send({ error: "GROWTH_REFLECTION_RUN_NOT_FOUND" });
    }
  );
}
