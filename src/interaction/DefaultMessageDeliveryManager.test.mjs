import assert from "node:assert/strict";
import test from "node:test";
import { DefaultMessageDeliveryManager } from "./DefaultMessageDeliveryManager.ts";

class FakeClock {
  time = 1000;
  nextId = 1;
  tasks = new Map();

  now = () => this.time;

  schedule = (callback, delayMs) => {
    const id = this.nextId++;
    this.tasks.set(id, { callback, dueAt: this.time + delayMs });
    return id;
  };

  cancel = (id) => this.tasks.delete(id);

  advanceBy(ms) {
    this.time += ms;
    const due = [...this.tasks.entries()]
      .filter(([, task]) => task.dueAt <= this.time)
      .sort((a, b) => a[1].dueAt - b[1].dueAt);
    for (const [id, task] of due) {
      this.tasks.delete(id);
      task.callback();
    }
  }
}

function createManager(options = {}) {
  const clock = new FakeClock();
  const sent = [];
  const faults = [];
  const manager = new DefaultMessageDeliveryManager({
    maxPendingMessages: options.maxPendingMessages ?? 4,
    replyTimeoutMs: options.replyTimeoutMs ?? 500,
    now: clock.now,
    scheduler: clock,
    send: (message) => {
      sent.push(message);
      return options.send ? options.send(message, sent) : true;
    },
    onFault: (fault) => faults.push(fault),
  });
  return { manager, clock, sent, faults };
}

test("messages are delivered FIFO with only one active backend request", () => {
  const { manager, sent } = createManager();
  manager.setConnectionState(true);
  const firstId = manager.enqueue({ source: "user-speech", turnId: "turn-1", text: " 第一条 " });
  const secondId = manager.enqueue({ source: "user-speech", turnId: "turn-2", text: "第二条" });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "第一条");
  assert.equal(manager.getSnapshot().activeMessageId, firstId);
  assert.equal(manager.getSnapshot().queuedCount, 1);

  manager.handleBackendMessage("第一条回复");
  assert.equal(sent.length, 2);
  assert.equal(sent[1].text, "第二条");
  assert.equal(manager.getSnapshot().activeMessageId, secondId);
  assert.equal(manager.getSnapshot().messages[0].state, "completed");

  manager.handleBackendMessage("第二条回复");
  assert.equal(manager.getSnapshot().activeMessageId, null);
  assert.equal(manager.getSnapshot().messages[1].state, "completed");
  manager.dispose();
});

test("a transport rejection blocks later messages until the failed message is retried", () => {
  let rejectFirst = true;
  const { manager, sent } = createManager({
    send: (message) => {
      sent.push(message);
      if (rejectFirst) {
        rejectFirst = false;
        return false;
      }
      return true;
    },
  });
  manager.setConnectionState(true);
  const firstId = manager.enqueue({ source: "user-text", text: "未被接受" });
  const secondId = manager.enqueue({ source: "user-text", text: "下一条" });

  let snapshot = manager.getSnapshot();
  assert.equal(snapshot.messages.find((message) => message.messageId === firstId).state, "failed");
  assert.equal(snapshot.blockedByFailedMessageId, firstId);
  assert.equal(snapshot.activeMessageId, null);
  assert.equal(sent.length, 1);

  assert.equal(manager.retryFailed(firstId), true);
  snapshot = manager.getSnapshot();
  assert.equal(snapshot.activeMessageId, firstId);
  assert.equal(snapshot.messages.find((message) => message.messageId === firstId).state, "waiting-reply");
  assert.equal(sent.length, 2);
  assert.equal(sent[1].text, "未被接受");

  manager.handleBackendMessage("重试成功");
  assert.equal(manager.getSnapshot().activeMessageId, secondId);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].text, "下一条");
  manager.dispose();
});

test("a failed message can be explicitly skipped before the FIFO continues", () => {
  let rejectFirst = true;
  const { manager, sent } = createManager({
    send: (message) => {
      sent.push(message);
      if (rejectFirst) {
        rejectFirst = false;
        return false;
      }
      return true;
    },
  });
  manager.setConnectionState(true);
  const firstId = manager.enqueue({ source: "user-text", text: "放弃此条" });
  const secondId = manager.enqueue({ source: "user-text", text: "继续下一条" });
  assert.equal(manager.getSnapshot().blockedByFailedMessageId, firstId);
  assert.equal(sent.length, 1);

  assert.equal(manager.skipFailed(firstId), true);
  assert.equal(manager.getSnapshot().blockedByFailedMessageId, null);
  assert.equal(manager.getSnapshot().activeMessageId, secondId);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].text, "继续下一条");
  manager.dispose();
});

test("disconnect makes an accepted request uncertain and reconnect never retries it", () => {
  const { manager, sent } = createManager();
  manager.setConnectionState(true);
  const firstId = manager.enqueue({ source: "user-speech", text: "可能已经执行" });
  manager.enqueue({ source: "user-speech", text: "后续指令" });

  manager.setConnectionState(false);
  let snapshot = manager.getSnapshot();
  assert.equal(snapshot.blockedByUncertainMessageId, firstId);
  assert.equal(snapshot.messages[0].state, "uncertain");
  assert.equal(snapshot.queuedCount, 1);

  manager.setConnectionState(true);
  assert.equal(sent.length, 1);
  assert.equal(manager.getSnapshot().queuedCount, 1);

  assert.equal(manager.resolveUncertain(firstId, "confirmed-completed"), true);
  snapshot = manager.getSnapshot();
  assert.equal(snapshot.messages[0].state, "completed");
  assert.equal(snapshot.activeMessageId, snapshot.messages[1].messageId);
  assert.equal(sent.length, 2);
  manager.dispose();
});

test("a thrown send result blocks the queue until explicit not-sent confirmation", () => {
  let shouldThrow = true;
  const { manager, sent } = createManager({
    send: () => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error("transport failed after invocation");
      }
      return true;
    },
  });
  manager.setConnectionState(true);
  const id = manager.enqueue({ source: "user-speech", text: "谨慎重试" });
  manager.enqueue({ source: "user-text", text: "后续消息" });

  assert.equal(manager.getSnapshot().blockedByUncertainMessageId, id);
  assert.equal(sent.length, 1);
  assert.equal(manager.resolveUncertain(id, "confirmed-not-sent"), true);
  assert.equal(sent.length, 2);
  assert.equal(manager.getSnapshot().activeMessageId, id);
  manager.dispose();
});

test("reply timeout becomes uncertain and requires explicit resolution", () => {
  const { manager, clock, sent } = createManager({ replyTimeoutMs: 100 });
  manager.setConnectionState(true);
  const id = manager.enqueue({ source: "user-text", text: "等待超时" });
  manager.enqueue({ source: "user-text", text: "不要越过" });

  clock.advanceBy(100);
  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.blockedByUncertainMessageId, id);
  assert.equal(snapshot.messages[0].state, "uncertain");
  assert.equal(sent.length, 1);
  manager.dispose();
});

test("queue capacity rejects new text explicitly without changing earlier messages", () => {
  const { manager, faults, sent } = createManager({ maxPendingMessages: 1 });
  manager.setConnectionState(true);
  const id = manager.enqueue({ source: "user-text", text: "第一条" });
  const rejected = manager.enqueue({ source: "user-text", text: "第二条" });

  assert.ok(id);
  assert.equal(rejected, null);
  assert.equal(manager.getSnapshot().messages.length, 1);
  assert.equal(manager.getSnapshot().messages[0].text, "第一条");
  assert.equal(faults[0].code, "delivery.queue-full");
  assert.equal(sent.length, 1);
  manager.dispose();
});

test("a synchronous backend final cannot cause overlapping sends", () => {
  let manager;
  const sent = [];
  manager = new DefaultMessageDeliveryManager({
    maxPendingMessages: 3,
    replyTimeoutMs: 500,
    now: () => 1000,
    scheduler: new FakeClock(),
    send(message) {
      sent.push(message.text);
      if (message.text === "第一条") manager.handleBackendMessage("即时回复");
      return true;
    },
  });
  manager.setConnectionState(true);
  manager.enqueue({ source: "user-text", text: "第一条" });
  manager.enqueue({ source: "user-text", text: "第二条" });

  assert.deepEqual(sent, ["第一条", "第二条"]);
  assert.equal(manager.getSnapshot().activeMessageId, manager.getSnapshot().messages[1].messageId);
  manager.dispose();
});

test("terminal history is immutable to callers and manager disposal is safe", () => {
  const { manager } = createManager();
  manager.setConnectionState(true);
  manager.enqueue({ source: "user-text", text: "冻结文本" });
  const snapshot = manager.getSnapshot();
  assert.equal(Object.isFrozen(snapshot.messages), true);
  assert.equal(Object.isFrozen(snapshot.messages[0]), true);
  assert.equal(manager.enqueue({ source: "user-text", text: " " }), null);
  manager.dispose();
  manager.dispose();
});
