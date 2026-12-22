import type { FastifyInstance } from "fastify";
import type { TaskPlanRepository } from "../planning/task-plan.repository.js";

export function registerAdminTaskPlanRoutes(
  app: FastifyInstance,
  repository: TaskPlanRepository
): void {
  app.get<{ Querystring: { principalId?: string; limit?: string } }>(
    "/admin/api/task-plans",
    async (request, reply) => {
      const principalId = request.query.principalId ?? "";
      if (!principalId) return reply.code(400).send({ error: "TASK_PLAN_PRINCIPAL_REQUIRED" });
      const limit = request.query.limit === undefined ? 20 : Number(request.query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        return reply.code(400).send({ error: "TASK_PLAN_LIMIT_INVALID" });
      }
      try {
        return { plans: repository.listPlans(principalId, limit) };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_LIST_FAILED" });
      }
    }
  );

  app.get<{ Params: { planId: string }; Querystring: { principalId?: string } }>(
    "/admin/api/task-plans/:planId",
    async (request, reply) => {
      const principalId = request.query.principalId ?? "";
      if (!principalId) return reply.code(400).send({ error: "TASK_PLAN_PRINCIPAL_REQUIRED" });
      try {
        const plan = repository.getPlan(principalId, request.params.planId);
        if (!plan) return reply.code(404).send({ error: "TASK_PLAN_NOT_FOUND" });
        return { plan, events: repository.listEvents(principalId, plan.id) };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_READ_FAILED" });
      }
    }
  );

  app.post<{ Params: { planId: string }; Body: { principalId?: string; expectedHash?: string; confirmation?: string } }>(
    "/admin/api/task-plans/:planId/accept",
    { schema: { body: { type: "object", additionalProperties: false, required: ["principalId", "expectedHash", "confirmation"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 128 },
      expectedHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
      confirmation: { type: "string", minLength: 1, maxLength: 160 }
    } } } },
    async (request, reply) => {
      try {
        return { plan: repository.acceptPlan(request.body.principalId!, request.params.planId,
          request.body.expectedHash!, request.body.confirmation!, "lan-admin") };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_ACCEPT_FAILED" });
      }
    }
  );

  app.post<{ Params: { planId: string; stepId: string }; Body: { principalId?: string } }>(
    "/admin/api/task-plans/:planId/steps/:stepId/start",
    { schema: { body: { type: "object", additionalProperties: false, required: ["principalId"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 128 }
    } } } },
    async (request, reply) => {
      try {
        return { plan: repository.startStep(request.body.principalId!, request.params.planId,
          request.params.stepId, "lan-admin") };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_STEP_START_FAILED" });
      }
    }
  );

  app.post<{ Params: { planId: string; stepId: string }; Body: { principalId?: string; resultSummary?: string; evidenceRefs?: string[] } }>(
    "/admin/api/task-plans/:planId/steps/:stepId/observation",
    { schema: { body: { type: "object", additionalProperties: false, required: ["principalId", "resultSummary", "evidenceRefs"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 128 },
      resultSummary: { type: "string", minLength: 1, maxLength: 2000 },
      evidenceRefs: { type: "array", minItems: 1, maxItems: 10, items: { type: "string", minLength: 1, maxLength: 500 } }
    } } } },
    async (request, reply) => {
      try {
        return { plan: repository.recordStepObservation({
          principalId: request.body.principalId!, planId: request.params.planId,
          stepId: request.params.stepId, actorId: "lan-admin",
          resultSummary: request.body.resultSummary!, evidenceRefs: request.body.evidenceRefs!
        }) };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_OBSERVATION_FAILED" });
      }
    }
  );

  app.post<{ Params: { planId: string; stepId: string }; Body: { principalId?: string; confirmation?: string } }>(
    "/admin/api/task-plans/:planId/steps/:stepId/reopen",
    { schema: { body: { type: "object", additionalProperties: false, required: ["principalId", "confirmation"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 128 },
      confirmation: { type: "string", minLength: 1, maxLength: 180 }
    } } } },
    async (request, reply) => {
      try {
        return { plan: repository.reopenStep(request.body.principalId!, request.params.planId,
          request.params.stepId, "lan-admin", request.body.confirmation!) };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_REOPEN_FAILED" });
      }
    }
  );

  app.post<{ Params: { planId: string; stepId: string }; Body: { principalId?: string; outcome?: "passed" | "failed" | "needs_review"; confirmation?: string } }>(
    "/admin/api/task-plans/:planId/steps/:stepId/verification",
    { schema: { body: { type: "object", additionalProperties: false, required: ["principalId", "outcome", "confirmation"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 128 },
      outcome: { type: "string", enum: ["passed", "failed", "needs_review"] },
      confirmation: { type: "string", minLength: 1, maxLength: 180 }
    } } } },
    async (request, reply) => {
      try {
        return { plan: repository.verifyStep({
          principalId: request.body.principalId!, planId: request.params.planId,
          stepId: request.params.stepId, actorId: "lan-admin",
          outcome: request.body.outcome!, confirmation: request.body.confirmation!
        }) };
      } catch (error) {
        return reply.code(409).send({ error: error instanceof Error ? error.message : "TASK_PLAN_VERIFY_FAILED" });
      }
    }
  );
}
