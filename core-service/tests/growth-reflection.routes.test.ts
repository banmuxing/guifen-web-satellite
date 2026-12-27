import assert from "node:assert/strict";
import Fastify from "fastify";
import test from "node:test";
import { registerAdminGrowthReflectionRoutes } from "../src/admin/admin-growth-reflection.routes.js";

test("Growth Reflection Admin API requires exact confirmation before model execution", async () => {
  let calls = 0;
  const service = {
    runManual: async (principalId: string, actorId: string) => {
      calls += 1;
      return { run: { id: "run-1", principalId, actorId, status: "completed" }, items: [] };
    },
    listRuns: () => [],
    getRunDetails: () => null
  };
  const app = Fastify();
  registerAdminGrowthReflectionRoutes(app, service as never);
  await app.ready();
  try {
    const rejected = await app.inject({
      method: "POST", url: "/admin/api/growth-reflection/run",
      payload: { principalId: "principal-a", confirmation: "run it" }
    });
    assert.equal(rejected.statusCode, 400);
    assert.equal(calls, 0);

    const accepted = await app.inject({
      method: "POST", url: "/admin/api/growth-reflection/run",
      payload: { principalId: "principal-a", confirmation: "RUN GROWTH REFLECTION principal-a" }
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(calls, 1);
    assert.equal(accepted.json().run.status, "completed");
  } finally {
    await app.close();
  }
});

test("Growth Reflection Admin API reports insufficient new experiences without retrying", async () => {
  let calls = 0;
  const service = {
    runManual: async () => {
      calls += 1;
      throw new Error("GROWTH_REFLECTION_NOT_ENOUGH_NEW_EXPERIENCES");
    },
    listRuns: () => [],
    getRunDetails: () => null
  };
  const app = Fastify();
  registerAdminGrowthReflectionRoutes(app, service as never);
  await app.ready();
  try {
    const response = await app.inject({
      method: "POST", url: "/admin/api/growth-reflection/run",
      payload: { principalId: "principal-a", confirmation: "RUN GROWTH REFLECTION principal-a" }
    });
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error, "GROWTH_REFLECTION_NOT_ENOUGH_NEW_EXPERIENCES");
    assert.equal(calls, 1);
  } finally {
    await app.close();
  }
});
