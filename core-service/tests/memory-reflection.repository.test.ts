import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { MemoryReflectionRepository, hashReflectionSourceMessages } from "../src/memory/memory-reflection.repository.js";

function setup() {
  const database = openDatabase(":memory:");
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  const conversation = dialogue.createConversation("principal-a", "reflection test");
  const repository = new MemoryReflectionRepository(database);
  const addTurn = (index: number) => {
    const accepted = dialogue.acceptUserMessage(
      "principal-a", conversation.id, "reflection-turn-" + index,
      "这是第 " + index + " 条长期项目上下文。"
    );
    dialogue.markProcessing("principal-a", accepted.turn.id);
    dialogue.completeAssistantMessage("principal-a", accepted.turn.id, "收到。");
    return accepted.userMessage;
  };
  return { database, dialogue, conversation, repository, addTurn };
}

test("automatic reflection is disabled by default and queues only after the configured completed-turn interval", () => {
  const state = setup();
  const defaults = state.repository.getSettings("principal-a");
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.paused, false);
  assert.equal(defaults.intervalTurns, 20);

  state.repository.updateSettings({
    principalId: "principal-a", actorId: "admin", enabled: true, intervalTurns: 5
  });
  for (let index = 1; index <= 4; index += 1) state.addTurn(index);
  assert.equal(state.repository.enqueueIfDue("principal-a", state.conversation.id), null);

  state.addTurn(5);
  const run = state.repository.enqueueIfDue("principal-a", state.conversation.id)!;
  assert.equal(run.status, "pending");
  assert.equal(run.trigger, "automatic");
  assert.equal(state.repository.getRunSourceMessages(run).length, 5);
  assert.equal(hashReflectionSourceMessages(state.repository.getRunSourceMessages(run)), run.sourceHash);
  assert.equal(state.repository.enqueueIfDue("principal-a", state.conversation.id), null);
  assert.equal(state.repository.getRunDetails("principal-a", run.id)?.items.length, 0);
  state.database.close();
});

test("reflection pause blocks automatic and manual work; manual runs remain explicitly auditable", () => {
  const state = setup();
  state.repository.updateSettings({
    principalId: "principal-a", actorId: "admin", enabled: true, paused: true, intervalTurns: 5
  });
  for (let index = 1; index <= 6; index += 1) state.addTurn(index);
  assert.equal(state.repository.enqueueIfDue("principal-a", state.conversation.id), null);
  assert.throws(
    () => state.repository.enqueueManual({ principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin" }),
    /MEMORY_REFLECTION_PAUSED/
  );

  state.repository.updateSettings({ principalId: "principal-a", actorId: "admin", paused: false, enabled: false });
  const manual = state.repository.enqueueManual({
    principalId: "principal-a", conversationId: state.conversation.id, actorId: "admin"
  });
  assert.equal(manual.trigger, "manual");
  assert.equal(manual.status, "pending");
  assert.equal(state.repository.claimNext()?.id, manual.id);
  assert.equal(state.repository.getRun("principal-a", manual.id)?.status, "running");
  state.database.close();
});

test("interrupted runs become indeterminate and are never automatically reclaimed", () => {
  const state = setup();
  state.repository.updateSettings({
    principalId: "principal-a", actorId: "admin", enabled: true, intervalTurns: 5
  });
  for (let index = 1; index <= 5; index += 1) state.addTurn(index);
  const run = state.repository.enqueueIfDue("principal-a", state.conversation.id)!;
  assert.equal(state.repository.claimNext()?.status, "running");
  assert.equal(state.repository.recoverInterruptedRuns(), 1);
  assert.equal(state.repository.getRun("principal-a", run.id)?.status, "indeterminate");
  assert.equal(state.repository.claimNext(), null);
  assert.throws(
    () => state.repository.resumeRun("principal-a", run.id, "admin"),
    /MEMORY_REFLECTION_RUN_NOT_RESUMABLE/
  );
  state.database.close();
});

test("reflection run items and events are append-only and principal scoped", () => {
  const state = setup();
  state.repository.updateSettings({ principalId: "principal-a", actorId: "admin", enabled: true, intervalTurns: 5 });
  for (let index = 1; index <= 5; index += 1) state.addTurn(index);
  const run = state.repository.enqueueIfDue("principal-a", state.conversation.id)!;
  const message = state.repository.getRunSourceMessages(run)[0]!;
  state.repository.recordRunItem({
    runId: run.id, principalId: "principal-a", candidateKeySha256: "a".repeat(64),
    memoryId: null, outcome: "rejected_invalid", sourceMessageIds: [message.id],
    reasonCode: "TEST_INVALID", explanation: "test audit"
  });
  const details = state.repository.getRunDetails("principal-a", run.id)!;
  assert.equal(details.items.length, 1);
  assert.equal(details.items[0]?.explanation, "test audit");
  assert.throws(() => state.database.prepare(
    "UPDATE memory_reflection_run_items SET reason_code = 'changed' WHERE run_id = ?"
  ).run(run.id), /append-only/);
  assert.throws(() => state.database.prepare(
    "UPDATE memory_reflection_events SET event_type = 'changed' WHERE run_id = ?"
  ).run(run.id), /append-only/);
  assert.throws(
    () => state.repository.getCompletedUserMessages("principal-b", state.conversation.id),
    /MEMORY_REFLECTION_CONVERSATION_NOT_FOUND/
  );
  state.database.close();
});
