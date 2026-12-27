import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { registerAdminGrowthRoutes } from "../src/admin/admin-growth.routes.js";
import { IdentityService } from "../src/identity/identity.service.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { CognitionRepository } from "../src/cognition/cognition.repository.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import type { ModelResponse } from "../src/model/model.types.js";

test("Growth evidence requires role/outcome checks and confirmed events can create reviewed memory", async () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-growth-routes-"));
  const database = openDatabase(":memory:");
  const ledger = new MemoryDeletionLedger(database, join(directory, "deletion-ledger.jsonl"));
  const memories = new MemoryRepository(database, ledger);
  const identity = new IdentityService(database);
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("growth-route-principal");
  const conversation = dialogue.createConversation("growth-route-principal");
  const accepted = dialogue.acceptUserMessage("growth-route-principal", conversation.id, "growth-route-request", "我更喜欢可验证的结论。");
  const cognition = new CognitionRepository(database);
  const claim = cognition.claimInvocation("growth-route-principal", accepted.turn.id, {
    identityVersion: 1, identityContentHash: "identity", projectionVersion: 1, projectionHash: "projection"
  });
  const response: ModelResponse = {
    requestId: "growth-route-request", provider: "test", model: "test-model",
    providerResponseId: "response", text: "已收到。", finishReason: "stop",
    usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4,
      cacheHitInputTokens: 0, cacheMissInputTokens: 2, reasoningTokens: 0 },
    durationMs: 1
  };
  const completed = cognition.completeInvocation("growth-route-principal", accepted.turn.id, response);
  const now = new Date().toISOString();
  const insertGrowthEvent = (id: string, evidenceKind: string, evidenceRef: string) => {
    database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, actor_type, occurred_at, recorded_at) VALUES (?, ?, 'experience_recorded', ?, ?, ?, ?, 'unverified', 'agent', ?, ?)")
      .run(id, "growth-route-principal", "核验证据", "待核验的经历记录。", evidenceKind, evidenceRef, now, now);
  };
  insertGrowthEvent("growth-assistant-message", "dialogue_message", completed.assistantMessage.id);
  insertGrowthEvent("growth-user-message", "dialogue_message", accepted.userMessage.id);
  insertGrowthEvent("growth-completed-model", "model_invocation", claim.invocation.id);

  const app = Fastify();
  registerAdminGrowthRoutes(app, { database, identity, memories, deletionLedger: ledger });
  await app.ready();
  try {
    const assistantEvidence = await app.inject({
      method: "POST", url: "/admin/api/growth-events/growth-assistant-message/verify",
      payload: { confirmation: "CONFIRM EVIDENCE FOR GROWTH EVENT growth-assistant-message" }
    });
    assert.equal(assistantEvidence.statusCode, 409);
    assert.equal(assistantEvidence.json().error, "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED_OR_NOT_COMPLETED_USER_MESSAGE");

    const completedModel = await app.inject({
      method: "POST", url: "/admin/api/growth-events/growth-completed-model/verify",
      payload: { confirmation: "CONFIRM EVIDENCE FOR GROWTH EVENT growth-completed-model" }
    });
    assert.equal(completedModel.statusCode, 409);
    assert.equal(completedModel.json().error, "GROWTH_MODEL_EVIDENCE_OUTCOME_MISMATCH");

    const missingConfirmation = await app.inject({
      method: "POST", url: "/admin/api/growth-events/growth-user-message/verify",
      payload: { confirmation: "" }
    });
    assert.equal(missingConfirmation.statusCode, 400);

    const verified = await app.inject({
      method: "POST", url: "/admin/api/growth-events/growth-user-message/verify",
      payload: { confirmation: "CONFIRM EVIDENCE FOR GROWTH EVENT growth-user-message" }
    });
    assert.equal(verified.statusCode, 200);
    assert.equal(verified.json().verificationStatus, "user_confirmed");

    const proposal = await app.inject({
      method: "POST", url: "/admin/api/growth-events/growth-user-message/propose-memory",
      payload: {
        principalId: "growth-route-principal", memoryType: "preference",
        content: "偏好可验证、有来源依据的结论。",
        importance: 80,
        confirmation: "PROPOSE GROWTH MEMORY growth-user-message"
      }
    });
    assert.equal(proposal.statusCode, 201);
    const memoryId = proposal.json().memory.item.id as string;
    assert.equal(proposal.json().status, "proposed_unconfirmed");
    assert.equal(proposal.json().memory.item.status, "proposed");

    const confirmed = await app.inject({
      method: "POST", url: "/admin/api/memories/" + memoryId + "/confirm",
      payload: { principalId: "growth-route-principal", confirmation: "CONFIRM MEMORY " + memoryId }
    });
    assert.equal(confirmed.statusCode, 200);
    assert.equal(confirmed.json().memory.item.status, "active");
    assert.equal((database.prepare("SELECT status FROM growth_event_memory_links WHERE memory_id = ?").get(memoryId) as {status:string}).status, "active");
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
