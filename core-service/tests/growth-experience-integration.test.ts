import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { CognitionRepository } from "../src/cognition/cognition.repository.js";
import { ResearchExecutionRepository } from "../src/cognition/research-execution.repository.js";

function claimInvocation(database: ReturnType<typeof openDatabase>, principalId: string, requestId: string) {
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal(principalId);
  const conversation = dialogue.createConversation(principalId);
  const turn = dialogue.acceptUserMessage(principalId, conversation.id, requestId, "研究");
  return new CognitionRepository(database).claimInvocation(principalId, turn.turn.id, {
    identityVersion: 1, identityContentHash: "identity", projectionVersion: 1, projectionHash: "projection"
  }).invocation;
}

test("captures failed research tool execution as a principal-scoped verified Growth experience", () => {
  const database = openDatabase(":memory:");
  try {
    const invocation = claimInvocation(database, "growth-research-principal", "research-failed");
    const repository = new ResearchExecutionRepository(database);
    const id = repository.begin(invocation.id, 0, "read_public_page", { url: "https://example.com/" });
    repository.complete(id, {
      toolId: "read_public_page", ok: false, error: "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT",
      trust: "untrusted_public_data", data: {}, durationMs: 7
    }, false);
    const event = database.prepare("SELECT principal_id, event_type, evidence_kind, evidence_ref, verification_status, origin FROM growth_events WHERE evidence_ref = ?")
      .get(id) as { principal_id: string; event_type: string; evidence_kind: string; evidence_ref: string; verification_status: string; origin: string };
    assert.deepEqual(event, {
      principal_id: "growth-research-principal", event_type: "experience_recorded",
      evidence_kind: "research_tool_execution", evidence_ref: id,
      verification_status: "system_verified", origin: "automatic"
    });
  } finally { database.close(); }
});

test("captures interrupted research executions as indeterminate without retrying", () => {
  const database = openDatabase(":memory:");
  try {
    const invocation = claimInvocation(database, "growth-restart-principal", "research-restart");
    const repository = new ResearchExecutionRepository(database);
    const id = repository.begin(invocation.id, 0, "web_search", { query: "public query" });
    assert.equal(repository.recoverPending(), 1);
    const event = database.prepare("SELECT verification_status, origin, summary FROM growth_events WHERE evidence_kind = 'research_tool_execution' AND evidence_ref = ?")
      .get(id) as { verification_status: string; origin: string; summary: string };
    assert.equal(event.verification_status, "system_verified");
    assert.equal(event.origin, "automatic");
    assert.match(event.summary, /indeterminate/);
    assert.equal(repository.recoverPending(), 0);
  } finally { database.close(); }
});
