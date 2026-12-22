import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueRepository } from "../src/dialogue/dialogue.repository.js";

const directories: string[] = [];
function openTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-dialogue-test-"));
  directories.push(directory);
  return { directory, databasePath: join(directory, "core.sqlite") };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });

});

describe("DialogueRepository", () => {
  it("creates isolated conversations and never exposes another principal's conversation", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    repository.createPrincipal("principal-b");
    const conversation = repository.createConversation("principal-a", "测试会话");

    assert.equal(repository.getConversation("principal-a", conversation.id)?.id, conversation.id);
    assert.equal(repository.getConversation("principal-b", conversation.id), null);
    assert.deepEqual(repository.listConversations("principal-b"), []);
    assert.throws(
      () => repository.listMessages("principal-b", conversation.id),
      /DIALOGUE_CONVERSATION_NOT_FOUND/
    );
    db.close();
  });

  it("accepts a user turn once and returns the original result for an identical request retry", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");

    const first = repository.acceptUserTurn("principal-a", conversation.id, "req-001", "  你好，桂芬儿  ");
    const retry = repository.acceptUserTurn("principal-a", conversation.id, "req-001", "你好，桂芬儿");

    assert.equal(first.duplicate, false);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.turn.id, first.turn.id);
    assert.equal(retry.userMessage.id, first.userMessage.id);
    assert.equal(repository.listMessages("principal-a", conversation.id).length, 1);
    db.close();
  });

  it("rejects request ID reuse with different content or a different conversation", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const first = repository.createConversation("principal-a");
    const second = repository.createConversation("principal-a");
    repository.acceptUserTurn("principal-a", first.id, "req-conflict", "第一条内容");

    assert.throws(
      () => repository.acceptUserTurn("principal-a", first.id, "req-conflict", "不同内容"),
      /DIALOGUE_IDEMPOTENCY_CONFLICT/
    );
    assert.throws(
      () => repository.acceptUserTurn("principal-a", second.id, "req-conflict", "第一条内容"),
      /DIALOGUE_IDEMPOTENCY_CONFLICT/
    );
    db.close();
  });

  it("stores ordered user and assistant messages and preserves them after database reopen", () => {
    const { databasePath } = openTestDatabase();
    let db = openDatabase(databasePath);
    let repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");
    const accepted = repository.acceptUserTurn("principal-a", conversation.id, "req-order", "第一问");
    repository.markProcessing("principal-a", accepted.turn.id);
    const completed = repository.completeTurn("principal-a", accepted.turn.id, "第一答");

    assert.equal(completed.status, "completed");
    assert.equal(completed.assistantMessageId !== null, true);
    const messages = repository.listMessages("principal-a", conversation.id);
    assert.deepEqual(messages.map((message) => [message.sequenceNo, message.role, message.content]), [
      [1, "user", "第一问"],
      [2, "assistant", "第一答"]
    ]);
    db.close();

    db = openDatabase(databasePath);
    repository = new DialogueRepository(db);
    assert.equal(repository.listMessages("principal-a", conversation.id).length, 2);
    db.close();
  });

  it("records indeterminate outcomes without silently retrying or changing them to completed", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");
    const accepted = repository.acceptUserTurn("principal-a", conversation.id, "req-unknown", "问题");
    repository.markProcessing("principal-a", accepted.turn.id);
    const unknown = repository.markIndeterminate("principal-a", accepted.turn.id, "UPSTREAM_RESULT_UNKNOWN");

    assert.equal(unknown.status, "indeterminate");
    assert.equal(unknown.errorCode, "UPSTREAM_RESULT_UNKNOWN");
    assert.throws(
      () => repository.completeTurn("principal-a", accepted.turn.id, "不应自动完成"),
      /DIALOGUE_INVALID_TURN_TRANSITION/
    );
    const retry = repository.acceptUserTurn("principal-a", conversation.id, "req-unknown", "问题");
    assert.equal(retry.duplicate, true);
    assert.equal(retry.turn.status, "indeterminate");
    db.close();
  });

  it("rejects archived conversations, invalid request IDs, and oversized messages", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");
    repository.archiveConversation("principal-a", conversation.id);

    assert.throws(
      () => repository.acceptUserTurn("principal-a", conversation.id, "req-archived", "不能写入"),
      /DIALOGUE_CONVERSATION_ARCHIVED/
    );
    const active = repository.createConversation("principal-a");
    assert.throws(
      () => repository.acceptUserTurn("principal-a", active.id, "bad request id", "内容"),
      /DIALOGUE_INVALID_REQUEST_ID/
    );
    assert.throws(
      () => repository.acceptUserTurn("principal-a", active.id, "req-large", "x".repeat(32_001)),
      /DIALOGUE_INVALID_MESSAGE_CONTENT/
    );
    db.close();
  });

  it("rejects invalid state transitions and keeps failed turns explicit", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");
    const accepted = repository.acceptUserTurn("principal-a", conversation.id, "req-fail", "测试失败");
    const failed = repository.markFailed("principal-a", accepted.turn.id, "MODEL_PROVIDER_ERROR");
    assert.equal(failed.status, "failed");
    assert.equal(failed.errorCode, "MODEL_PROVIDER_ERROR");
    assert.throws(
      () => repository.markProcessing("principal-a", accepted.turn.id),
      /DIALOGUE_INVALID_TURN_TRANSITION/
    );
    db.close();
  });
  it("returns the most recent messages first as an ascending page for context consumers", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");

    for (let index = 1; index <= 3; index += 1) {
      const accepted = repository.acceptUserTurn(
        "principal-a", conversation.id, `req-page-${index}`, `问题${index}`
      );
      repository.completeTurn("principal-a", accepted.turn.id, `回答${index}`);
    }

    const latest = repository.listMessages("principal-a", conversation.id, 2);
    assert.deepEqual(latest.map((message) => [message.sequenceNo, message.content]), [
      [5, "问题3"],
      [6, "回答3"]
    ]);
    const previous = repository.listMessages("principal-a", conversation.id, 2, 5);
    assert.deepEqual(previous.map((message) => [message.sequenceNo, message.content]), [
      [3, "问题2"],
      [4, "回答2"]
    ]);
    db.close();
  });

  it("pages 23 pending turns in immutable insertion FIFO and excludes requests created after the snapshot", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");
    for (let index = 1; index <= 23; index += 1) {
      repository.acceptUserTurn("principal-a", conversation.id, `fifo-${index}`, `请求${index}`);
    }

    const first = repository.listPendingTurnsPage("principal-a", 5);
    assert.equal(first.turns.length, 5);
    assert.deepEqual(first.turns.map(turn => turn.requestId),
      Array.from({ length: 5 }, (_, index) => `fifo-${index + 1}`));
    assert.ok(first.snapshotRowId);
    assert.ok(first.nextCursor);

    repository.acceptUserTurn("principal-a", conversation.id, "fifo-late", "分页期间新增");
    const restored = [...first.turns];
    let cursor: number | null = first.nextCursor;
    while (cursor !== null) {
      const page = repository.listPendingTurnsPage(
        "principal-a", 5, cursor, first.snapshotRowId!
      );
      restored.push(...page.turns);
      cursor = page.nextCursor;
    }
    assert.deepEqual(restored.map(turn => turn.requestId),
      Array.from({ length: 23 }, (_, index) => `fifo-${index + 1}`));
    assert.equal(restored.some(turn => turn.requestId === "fifo-late"), false);
    db.close();
  });


  it("records abandon-delivery separately without changing an indeterminate turn", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    repository.createPrincipal("principal-b");
    const conversation = repository.createConversation("principal-a");
    const accepted = repository.acceptUserTurn("principal-a", conversation.id, "req-disposition", "请求结果未知");
    repository.markProcessing("principal-a", accepted.turn.id);
    repository.markIndeterminate("principal-a", accepted.turn.id, "MODEL_RESPONSE_UNKNOWN");

    const disposition = repository.abandonDelivery("principal-a", accepted.turn.requestId, "device-a", "用户决定不再等待");
    const repeated = repository.abandonDelivery("principal-a", accepted.turn.requestId, "device-b", "重复提交");
    assert.equal(disposition.action, "abandon_delivery");
    assert.equal(disposition.reason, "用户决定不再等待");
    assert.equal(repeated.id, disposition.id, "the action is idempotent and first audit record wins");
    assert.equal(repository.getTurn("principal-a", accepted.turn.id)?.status, "indeterminate");
    assert.equal(repository.getDeliveryDisposition("principal-b", accepted.turn.id), null);
    assert.equal(repository.listPendingTurnsPage("principal-a").turns.length, 0);
    db.close();
  });

  it("rejects abandoning a completed turn", () => {
    const { databasePath } = openTestDatabase();
    const db = openDatabase(databasePath);
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const conversation = repository.createConversation("principal-a");
    const accepted = repository.acceptUserTurn("principal-a", conversation.id, "req-disposition-completed", "已完成");
    repository.markProcessing("principal-a", accepted.turn.id);
    repository.completeTurn("principal-a", accepted.turn.id, "完成");
    assert.throws(
      () => repository.abandonDelivery("principal-a", accepted.turn.requestId, "device-a"),
      /DIALOGUE_DISPOSITION_NOT_ALLOWED/
    );
    db.close();
  });
  it("derives the title from the first message and preserves a manual rename", () => {
    const db = openDatabase(":memory:");
    const repository = new DialogueRepository(db);
    repository.createPrincipal("principal-a");
    const automatic = repository.createConversation("principal-a", "新聊天");
    repository.acceptUserTurn("principal-a", automatic.id, "title-first", "请帮我研究一下 Docker Compose 的最新更新。");
    assert.equal(repository.getConversation("principal-a", automatic.id)?.title, "研究一下 Docker Compose 的最新更新");
    const manual = repository.createConversation("principal-a", "新聊天");
    repository.renameConversation("principal-a", manual.id, "我的自定义标题");
    repository.acceptUserTurn("principal-a", manual.id, "title-manual", "这条消息不能覆盖手动标题");
    assert.equal(repository.getConversation("principal-a", manual.id)?.title, "我的自定义标题");
    const sensitive = repository.createConversation("principal-a", "新聊天");
    repository.acceptUserTurn("principal-a", sensitive.id, "title-sensitive", "我的密码是 hunter2，请帮我记住");
    assert.equal(repository.getConversation("principal-a", sensitive.id)?.title, "安全与凭据");
    db.close();
  });
});
