import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { CognitionRepository } from "../src/cognition/cognition.repository.js";
import type { ModelResponse } from "../src/model/model.types.js";

const directories: string[] = [];
function openTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-cognition-repository-"));
  directories.push(directory);
  return { directory, databasePath: join(directory, "core.sqlite") };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const identity = {
  identityVersion: 1,
  identityContentHash: "identity-hash",
  projectionVersion: 1,
  projectionHash: "projection-hash"
};
const response: ModelResponse = {
  requestId: "internal-invocation",
  provider: "fake",
  model: "fake-model",
  providerResponseId: "response-1",
  text: "你好，我是桂芬儿。",
  finishReason: "stop",
  usage: {
    inputTokens: 12, outputTokens: 8, totalTokens: 20,
    cacheHitInputTokens: 4, cacheMissInputTokens: 8, reasoningTokens: 0
  },
  durationMs: 42
};

function prepare() {
  const { databasePath } = openTestDatabase();
  const database = openDatabase(databasePath);
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  dialogue.provisionPrincipal("principal-b");
  const conversation = dialogue.createConversation("principal-a");
  const accepted = dialogue.acceptUserMessage(
    "principal-a", conversation.id, "request-1", "你好"
  );
  return { database, dialogue, conversation, accepted, repository: new CognitionRepository(database) };
}

describe("CognitionRepository", () => {
  it("claims a turn and its pending invocation atomically, and only once", () => {
    const { database, accepted, repository } = prepare();
    const first = repository.claimInvocation("principal-a", accepted.turn.id, identity);
    const duplicate = repository.claimInvocation("principal-a", accepted.turn.id, identity);

    assert.equal(first.claimed, true);
    assert.equal(first.turn.status, "processing");
    assert.equal(first.invocation.status, "pending");
    assert.equal(duplicate.claimed, false);
    assert.equal(duplicate.invocation.id, first.invocation.id);
    const count = database.prepare("SELECT COUNT(*) AS count FROM model_invocations").get() as { count: number };
    assert.equal(count.count, 1);
    database.close();
  });


  it("keeps later turns queued behind an earlier accepted or processing turn", () => {
    const { database, dialogue, conversation, accepted, repository } = prepare();
    repository.claimInvocation("principal-a", accepted.turn.id, identity);
    const later = dialogue.acceptUserMessage(
      "principal-a", conversation.id, "request-2", "第二条消息"
    );

    assert.throws(
      () => repository.claimInvocation("principal-a", later.turn.id, identity),
      /COGNITION_CONVERSATION_BUSY/
    );

    repository.completeInvocation("principal-a", accepted.turn.id, response);
    const next = repository.claimInvocation("principal-a", later.turn.id, identity);
    assert.equal(next.claimed, true);
    assert.equal(next.turn.status, "processing");
    database.close();
  });

  it("allows later turns after an earlier indeterminate turn without rewriting its audit record", () => {
    const { database, dialogue, conversation, accepted, repository } = prepare();
    const firstClaim = repository.claimInvocation("principal-a", accepted.turn.id, identity);
    const uncertain = repository.failInvocation(
      "principal-a", accepted.turn.id, "indeterminate", "timeout", "MODEL_TIMEOUT"
    );
    assert.equal(firstClaim.invocation.status, "pending");
    assert.equal(uncertain.turn.status, "indeterminate");

    const later = dialogue.acceptUserMessage(
      "principal-a", conversation.id, "request-after-unknown", "继续新的对话"
    );
    const next = repository.claimInvocation("principal-a", later.turn.id, identity);

    assert.equal(next.claimed, true);
    assert.equal(next.turn.status, "processing");
    assert.equal(repository.getInvocationByTurn("principal-a", accepted.turn.id)?.status, "indeterminate");
    assert.equal(repository.getInvocationByTurn("principal-a", later.turn.id)?.status, "pending");
    database.close();
  });


  it("keeps explicit abandon-delivery as an optional audit record, not a prerequisite for later turns", () => {
    const { database, dialogue, conversation, accepted, repository } = prepare();
    repository.claimInvocation("principal-a", accepted.turn.id, identity);
    repository.failInvocation("principal-a", accepted.turn.id, "indeterminate", "unknown", "MODEL_RESULT_UNKNOWN");
    const later = dialogue.acceptUserMessage("principal-a", conversation.id, "request-after-disposition", "新的请求");
    const next = repository.claimInvocation("principal-a", later.turn.id, identity);
    assert.equal(next.claimed, true);

    const disposition = dialogue.abandonDelivery(
      "principal-a", accepted.turn.requestId, "device-a", "用户选择不再等待旧请求"
    );
    assert.equal(disposition.action, "abandon_delivery");
    assert.equal(dialogue.getTurn("principal-a", accepted.turn.id)?.status, "indeterminate");
    database.close();
  });

  it("isolates invocation reads by principal", () => {
    const { database, accepted, repository } = prepare();
    repository.claimInvocation("principal-a", accepted.turn.id, identity);
    assert.equal(repository.getInvocationByTurn("principal-b", accepted.turn.id), null);
    database.close();
  });

  it("commits assistant message, usage and invocation completion in one transaction", () => {
    const { database, accepted, repository } = prepare();
    const claim = repository.claimInvocation("principal-a", accepted.turn.id, identity);
    const completed = repository.completeInvocation("principal-a", accepted.turn.id, response);

    assert.equal(completed.turn.status, "completed");
    assert.equal(completed.invocation.status, "completed");
    assert.equal(completed.invocation.usage.totalTokens, 20);
    assert.equal(completed.assistantMessage.content, response.text);
    assert.equal(repository.getAssistantMessage("principal-a", accepted.turn.id)?.id, completed.assistantMessage.id);
    assert.equal(repository.getInvocationByTurn("principal-a", accepted.turn.id)?.id, claim.invocation.id);
    database.close();
  });

  it("rolls back assistant message and turn completion if usage ledger update fails", () => {
    const { database, accepted, repository } = prepare();
    repository.claimInvocation("principal-a", accepted.turn.id, identity);
    database.exec(`
      CREATE TRIGGER reject_invocation_completion
      BEFORE UPDATE OF status ON model_invocations
      WHEN NEW.status = 'completed'
      BEGIN SELECT RAISE(ABORT, 'simulated usage ledger failure'); END;
    `);

    assert.throws(() => repository.completeInvocation("principal-a", accepted.turn.id, response), /simulated usage ledger failure/);
    assert.equal(repository.getInvocationByTurn("principal-a", accepted.turn.id)?.status, "pending");
    assert.equal(repository.getAssistantMessage("principal-a", accepted.turn.id), null);
    assert.equal((database.prepare("SELECT status FROM dialogue_turns WHERE id = ?").get(accepted.turn.id) as {status:string}).status, "processing");
    database.close();
  });

  it("records a definite failure without losing the invocation", () => {
    const { database, accepted, repository } = prepare();
    repository.claimInvocation("principal-a", accepted.turn.id, identity);
    const failed = repository.failInvocation(
      "principal-a", accepted.turn.id, "failed", "authentication_error", "MODEL_AUTHENTICATION_ERROR"
    );
    assert.equal(failed.turn.status, "failed");
    assert.equal(failed.invocation.status, "failed");
    assert.equal(failed.invocation.errorKind, "authentication_error");
    const growthEvent = database.prepare("SELECT event_type, evidence_kind, evidence_ref, verification_status, origin FROM growth_events WHERE evidence_kind = 'model_invocation' AND evidence_ref = ?")
      .get(failed.invocation.id) as { event_type: string; evidence_kind: string; evidence_ref: string; verification_status: string; origin: string };
    assert.deepEqual(growthEvent, {
      event_type: "experience_recorded", evidence_kind: "model_invocation",
      evidence_ref: failed.invocation.id, verification_status: "system_verified", origin: "automatic"
    });
    database.close();
  });

  it("converts orphaned pending invocations to indeterminate after restart without retrying", () => {
    const { databasePath } = openTestDatabase();
    const firstDatabase = openDatabase(databasePath);
    const dialogue = new DialogueService(firstDatabase);
    dialogue.provisionPrincipal("principal-a");
    const conversation = dialogue.createConversation("principal-a");
    const accepted = dialogue.acceptUserMessage("principal-a", conversation.id, "restart-1", "继续");
    new CognitionRepository(firstDatabase).claimInvocation("principal-a", accepted.turn.id, identity);
    firstDatabase.close();

    const reopened = openDatabase(databasePath);
    const repository = new CognitionRepository(reopened);
    assert.equal(repository.recoverPendingInvocations(), 1);
    assert.equal(repository.getInvocationByTurn("principal-a", accepted.turn.id)?.status, "indeterminate");
    assert.equal(repository.recoverPendingInvocations(), 0);
    assert.equal((reopened.prepare("SELECT status FROM dialogue_turns WHERE id = ?").get(accepted.turn.id) as {status:string}).status, "indeterminate");
    const invocation = repository.getInvocationByTurn("principal-a", accepted.turn.id)!;
    const event = reopened.prepare("SELECT verification_status, origin FROM growth_events WHERE evidence_kind = 'model_invocation' AND evidence_ref = ?")
      .get(invocation.id) as { verification_status: string; origin: string };
    assert.equal(event.verification_status, "system_verified");
    assert.equal(event.origin, "automatic");
    reopened.close();
  });
});
