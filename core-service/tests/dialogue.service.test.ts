import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";

const directories: string[] = [];
function openTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-dialogue-service-test-"));
  directories.push(directory);
  return { directory, databasePath: join(directory, "core.sqlite") };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("DialogueService", () => {
  it("creates conversations and exposes a principal-scoped application interface", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);
    service.provisionPrincipal("principal-a");
    service.provisionPrincipal("principal-b");
    const conversation = service.createConversation("principal-a", "  日常交流  ");

    assert.equal(conversation.title, "日常交流");
    assert.equal(service.getConversation("principal-a", conversation.id)?.id, conversation.id);
    assert.equal(service.getConversation("principal-b", conversation.id), null);
    assert.throws(
      () => service.getHistory("principal-b", conversation.id),
      /DIALOGUE_CONVERSATION_NOT_FOUND/
    );
    database.close();
  });

  it("accepts an input once and returns the same turn for duplicate delivery", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);
    service.provisionPrincipal("principal-a");
    const conversation = service.createConversation("principal-a");

    const first = service.acceptUserMessage(
      "principal-a", conversation.id, "satellite-req-1", "你好，桂芬儿"
    );
    const duplicate = service.acceptUserMessage(
      "principal-a", conversation.id, "satellite-req-1", "你好，桂芬儿"
    );

    assert.equal(first.duplicate, false);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.turn.id, first.turn.id);
    assert.equal(service.getHistory("principal-a", conversation.id).length, 1);
    database.close();
  });

  it("does not turn a duplicate accepted request into a second processing attempt", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);
    service.provisionPrincipal("principal-a");
    const conversation = service.createConversation("principal-a");
    const accepted = service.acceptUserMessage(
      "principal-a", conversation.id, "satellite-req-2", "帮我记住这个约定"
    );
    service.markProcessing("principal-a", accepted.turn.id);
    service.markIndeterminate("principal-a", accepted.turn.id, "MODEL_RESULT_UNKNOWN");

    const redelivery = service.acceptUserMessage(
      "principal-a", conversation.id, "satellite-req-2", "帮我记住这个约定"
    );

    assert.equal(redelivery.duplicate, true);
    assert.equal(redelivery.turn.status, "indeterminate");
    assert.equal(service.getHistory("principal-a", conversation.id).length, 1);
    database.close();
  });

  it("completes a turn and returns the ordered history page", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);
    service.provisionPrincipal("principal-a");
    const conversation = service.createConversation("principal-a");
    const accepted = service.acceptUserMessage(
      "principal-a", conversation.id, "satellite-req-3", "今天忙吗？"
    );

    service.markProcessing("principal-a", accepted.turn.id);
    const completed = service.completeAssistantMessage(
      "principal-a", accepted.turn.id, "不忙，怎么啦？"
    );

    assert.equal(completed.status, "completed");
    assert.deepEqual(
      service.getHistory("principal-a", conversation.id).map(message => message.role),
      ["user", "assistant"]
    );
    database.close();
  });

  it("validates principal identifiers and conversation titles", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);

    assert.throws(() => service.provisionPrincipal("   "), /DIALOGUE_INVALID_PRINCIPAL_ID/);
    assert.throws(() => service.createConversation("   "), /DIALOGUE_INVALID_PRINCIPAL_ID/);
    assert.throws(
      () => service.createConversation("principal-a", "x".repeat(201)),
      /DIALOGUE_INVALID_CONVERSATION_TITLE/
    );
    database.close();
  });

  it("archives conversations without deleting their history", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);
    service.provisionPrincipal("principal-a");
    const conversation = service.createConversation("principal-a");
    const accepted = service.acceptUserMessage(
      "principal-a", conversation.id, "satellite-req-4", "保留这条记录"
    );
    const archived = service.archiveConversation("principal-a", conversation.id);

    assert.equal(archived.status, "archived");
    assert.equal(service.getHistory("principal-a", conversation.id).length, 1);
    assert.throws(
      () => service.acceptUserMessage("principal-a", conversation.id, "satellite-req-5", "新消息"),
      /DIALOGUE_CONVERSATION_ARCHIVED/
    );
    assert.equal(service.getTurn("principal-a", accepted.turn.id)?.id, accepted.turn.id);
    database.close();
  });
  it("replays the original idempotent request after its conversation is archived", () => {
    const { databasePath } = openTestDatabase();
    const database = openDatabase(databasePath);
    const service = new DialogueService(database);
    service.provisionPrincipal("principal-a");
    const conversation = service.createConversation("principal-a");
    const accepted = service.acceptUserMessage(
      "principal-a", conversation.id, "archived-replay-1", "这条请求已经收到"
    );
    service.archiveConversation("principal-a", conversation.id);

    const replay = service.acceptUserMessage(
      "principal-a", conversation.id, "archived-replay-1", "这条请求已经收到"
    );

    assert.equal(replay.duplicate, true);
    assert.equal(replay.turn.id, accepted.turn.id);
    assert.throws(
      () => service.acceptUserMessage("principal-a", conversation.id, "archived-replay-2", "新请求"),
      /DIALOGUE_CONVERSATION_ARCHIVED/
    );
    database.close();
  });

});
