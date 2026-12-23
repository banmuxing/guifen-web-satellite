import assert from "node:assert/strict";
import Fastify from "fastify";
import test from "node:test";
import { registerAdminMemoryReflectionRoutes } from "../src/admin/admin-memory-reflection.routes.js";
import type { MemoryReflectionService } from "../src/memory/memory-reflection.service.js";

test("admin reflection routes expose settings, manual runs, run details, and explicit resume", async () => {
  const calls: string[] = [];
  const settings = {
    principalId: "principal-a", enabled: false, paused: false, intervalTurns: 20,
    maxCandidates: 3, maxInputChars: 8000, dailyTokenBudget: 16384,
    updatedAt: null, updatedBy: null
  };
  const run = {
    id: "run-a", principalId: "principal-a", conversationId: "conversation-a",
    sourceStartSequence: 1, sourceEndSequence: 9, sourceHash: "a".repeat(64),
    policyVersion: 1, trigger: "manual" as const, status: "pending" as const,
    attemptCount: 0, inputTokens: null, outputTokens: null, candidateCount: 0,
    duplicateCount: 0, skippedCount: 0, errorCode: null, createdAt: "2026-12-23T00:00:00.000Z",
    startedAt: null, completedAt: null
  };
  const service = {
    getSettings: () => settings,
    updateSettings: (input: { enabled?: boolean }) => {
      calls.push("settings:" + String(input.enabled));
      return { ...settings, enabled: input.enabled ?? false };
    },
    enqueueManual: () => { calls.push("manual"); return run; },
    listRuns: () => [run],
    getRunDetails: () => ({ run, items: [] }),
    resumeRun: () => { calls.push("resume"); return { ...run, status: "pending" as const }; }
  } as unknown as MemoryReflectionService;
  const app = Fastify();
  registerAdminMemoryReflectionRoutes(app, service);
  await app.ready();
  try {
    const getSettings = await app.inject({ method: "GET", url: "/admin/api/reflection/settings?principalId=principal-a" });
    assert.equal(getSettings.statusCode, 200);
    assert.equal(getSettings.json().settings.enabled, false);

    const update = await app.inject({
      method: "PUT", url: "/admin/api/reflection/settings",
      payload: { principalId: "principal-a", enabled: true }
    });
    assert.equal(update.statusCode, 200);
    assert.equal(update.json().settings.enabled, true);

    const invalid = await app.inject({
      method: "PUT", url: "/admin/api/reflection/settings",
      payload: { principalId: "principal-a", intervalTurns: 1 }
    });
    assert.equal(invalid.statusCode, 400);

    const manual = await app.inject({
      method: "POST", url: "/admin/api/reflection/run",
      payload: { principalId: "principal-a", conversationId: "conversation-a" }
    });
    assert.equal(manual.statusCode, 202);
    const runs = await app.inject({ method: "GET", url: "/admin/api/reflection/runs?principalId=principal-a" });
    assert.equal(runs.statusCode, 200);
    assert.equal(runs.json().runs.length, 1);
    const details = await app.inject({
      method: "GET", url: "/admin/api/reflection/runs/run-a?principalId=principal-a"
    });
    assert.equal(details.statusCode, 200);
    const resume = await app.inject({
      method: "POST", url: "/admin/api/reflection/runs/run-a/resume",
      payload: { principalId: "principal-a" }
    });
    assert.equal(resume.statusCode, 200);
    assert.deepEqual(calls, ["settings:true", "manual", "resume"]);
  } finally {
    await app.close();
  }
});
