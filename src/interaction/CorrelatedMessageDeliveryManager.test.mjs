import assert from "node:assert/strict";
import test from "node:test";
import { CorrelatedMessageDeliveryManager } from "./CorrelatedMessageDeliveryManager.ts";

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
    const due = [...this.tasks.entries()].filter(([, task]) => task.dueAt <= this.time);
    for (const [id, task] of due) { this.tasks.delete(id); task.callback(); }
  }
}

const capability = {
  mode: "request-id",
  protocolVersion: 1,
  idempotency: true,
  statusQuery: true,
  eventResume: true,
};

function createHarness(overrides = {}) {
  const clock = new FakeClock();
  const submitted = [];
  const faults = [];
  const unsolicited = [];
  const notifications = [];
  const requestUpdates = [];
  const recoveryCalls = [];
  let nextRequest = 1;
  const manager = new CorrelatedMessageDeliveryManager({
    capability,
    maxPendingMessages: 5,
    maxHistoryMessages: 5,
    maxTrackedRequests: 5,
    maxSeenEventIds: 20,
    replyTimeoutMs: 500,
    now: clock.now,
    scheduler: clock,
    createRequestId: () => `request-${nextRequest++}`,
    submit: (request) => { submitted.push(request); return true; },
    recoverRequest: async (requestId, afterStreamCursor) => {
      recoveryCalls.push({ requestId, afterStreamCursor });
      return [];
    },
    onRequestUpdate: (request) => requestUpdates.push(request),
    onFault: (fault) => faults.push(fault),
    onUnsolicited: (event) => unsolicited.push(event),
    onNotificationAccepted: (id) => notifications.push(id),
    ...overrides,
  });
  return { manager, clock, submitted, faults, unsolicited, notifications, requestUpdates, recoveryCalls };
}

const event = (type, eventId, fields = {}) => ({
  protocolVersion: 1, type, eventId, ...fields,
});

test("submits each FIFO message with its own requestId and waits for matching completed event", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "第一条" });
  const second = h.manager.enqueue({ source: "user-speech", turnId: "turn-2", text: "第二条" });
  assert.equal(h.submitted.length, 1);
  assert.equal(h.submitted[0].requestId, "request-1:1");
  assert.equal(h.manager.getSnapshot().activeMessageId, first);

  h.manager.handleBackendEvent(event("request.completed", "done-other", {
    requestId: "not-request-1", finalSequence: -1,
  }));
  assert.equal(h.manager.getSnapshot().activeMessageId, first);
  h.manager.handleBackendEvent(event("request.completed", "done-1", {
    requestId: "request-1:1", finalSequence: 1,
  }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "waiting-reply");
  h.manager.handleBackendEvent(event("assistant.output.delta", "delta-1", {
    requestId: "request-1:1", sequence: 1, text: "乙",
  }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "delta-0", {
    requestId: "request-1:1", sequence: 0, text: "甲",
  }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "completed");
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[1].text, "第二条");
  assert.equal(h.manager.getSnapshot().activeMessageId, second);
  h.manager.dispose();
});

test("preserves the Core conversation routing identity through enqueue and submit", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "发给旧会话", conversationId: "conversation-old" });
  assert.equal(h.submitted[0].conversationId, "conversation-old");
  h.manager.dispose();
});

test("plain legacy text cannot complete a request in strict correlation mode", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "请求" });
  h.manager.handleBackendMessage("这是一条没有 requestId 的迟到文本");
  assert.equal(h.manager.getSnapshot().messages[0].state, "waiting-reply");
  assert.equal(h.manager.getSnapshot().activeMessageId, h.manager.getSnapshot().messages[0].messageId);
  assert.equal(h.faults.at(-1).code, "delivery.uncorrelated-message");
  h.manager.dispose();
});

test("completion with a missing output sequence keeps the message active until the gap is filled", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "分段回复" });
  h.manager.handleBackendEvent(event("request.completed", "done", { requestId: "request-1:1", finalSequence: 2 }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "d0", { requestId: "request-1:1", sequence: 0, text: "A" }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "d2", { requestId: "request-1:1", sequence: 2, text: "C" }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "waiting-reply");
  assert.equal(h.manager.getSnapshot().activeMessageId, h.manager.getSnapshot().messages[0].messageId);
  h.manager.handleBackendEvent(event("assistant.output.delta", "d1", { requestId: "request-1:1", sequence: 1, text: "B" }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "completed");
  h.manager.dispose();
});

test("request.failed blocks FIFO until the user explicitly skips the known failed request", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "会失败" });
  const next = h.manager.enqueue({ source: "user-text", text: "下一条" });
  h.manager.handleBackendEvent(event("request.failed", "failed", {
    requestId: "request-1:1", code: "tool.error", message: "执行失败",
    outcome: "execution-failed", retryable: false,
  }));
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages[0].state, "failed");
  assert.equal(snapshot.activeMessageId, null);
  assert.equal(snapshot.blockedByFailedMessageId, h.manager.getSnapshot().messages[0].messageId);
  assert.equal(h.submitted.length, 1);
  assert.equal(h.manager.skipFailed(snapshot.blockedByFailedMessageId), true);
  assert.equal(h.submitted.length, 2);
  assert.equal(h.manager.getSnapshot().activeMessageId, next);
  h.manager.dispose();
});

test("unsolicited output and notification acknowledgements never complete user requests", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "用户请求" });
  h.manager.handleBackendEvent(event("assistant.unsolicited", "unsolicited", { sequence: 0, text: "主动发言" }));
  h.manager.handleBackendEvent(event("notification.accepted", "notification", { notificationId: "wake-1" }));
  assert.equal(h.unsolicited.length, 1);
  assert.deepEqual(h.notifications, ["wake-1"]);
  assert.equal(h.manager.getSnapshot().messages[0].state, "waiting-reply");
  h.manager.dispose();
});

test("timeout preserves the old request as uncertain but does not block a new independent requestId", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "结果未知的旧请求" });
  const second = h.manager.enqueue({ source: "user-text", text: "新的独立请求" });
  h.clock.advanceBy(500);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, first);
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[0].requestId, "request-1:1");
  assert.equal(h.submitted[1].requestId, "request-2:2");
  assert.equal(h.submitted[1].text, "新的独立请求");
  assert.equal(h.manager.getSnapshot().activeMessageId, second);
  h.manager.handleBackendEvent(event("request.completed", "late-done", { requestId: "request-1:1", finalSequence: -1 }));
  assert.equal(h.manager.getSnapshot().messages.find(message => message.messageId === first).state, "completed");
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, null);
  assert.equal(h.manager.getSnapshot().activeMessageId, second);
  h.clock.advanceBy(500);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, second,
    "late completion of the old request must not cancel the new request timeout");
  h.manager.dispose();
});

// An uncertain historical request must never become a conversation-wide FIFO lock.
test("a completed new request continues dispatching while an older request remains uncertain", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const old = h.manager.enqueue({ source: "user-text", text: "旧请求结果未知" });
  h.manager.enqueue({ source: "user-text", text: "第二条新消息" });
  h.clock.advanceBy(500);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, old);
  assert.equal(h.submitted.length, 2);
  h.manager.handleBackendEvent(event("request.completed", "new-done-2", {
    requestId: "request-2:2", finalSequence: -1,
  }));
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, old);
  const third = h.manager.enqueue({ source: "user-text", text: "第三条新消息" });
  assert.ok(third);
  assert.equal(h.submitted.length, 3);
  assert.equal(h.submitted[2].requestId, "request-3:3");
  assert.equal(h.submitted[2].text, "第三条新消息");
  h.manager.dispose();
});

test("a late failure for an old uncertain request cannot clear a newer active request", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "旧请求结果未知" });
  const second = h.manager.enqueue({ source: "user-text", text: "新请求正在处理" });
  h.clock.advanceBy(500);
  assert.equal(h.manager.getSnapshot().activeMessageId, second);
  h.manager.handleBackendEvent(event("request.failed", "old-failed-late", {
    requestId: "request-1:1", code: "old-failure", message: "旧请求失败",
    outcome: "execution-failed", retryable: false,
  }));
  assert.equal(h.manager.getSnapshot().messages.find(message => message.messageId === first).state, "failed");
  assert.equal(h.manager.getSnapshot().activeMessageId, second);
  h.manager.dispose();
});
test("restored uncertain Core history does not resubmit old work and allows a new request", async () => {
  const h = createHarness();
  h.manager.restorePending([{
    requestId: "server-old-request", conversationId: "conversation-1", turnId: "turn-1",
    sequenceNo: 1, text: "Core 中的旧请求", status: "indeterminate",
  }]);
  h.manager.setConnectionState(true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.recoveryCalls[0].requestId, "server-old-request");
  assert.equal(h.submitted.length, 0);
  const next = h.manager.enqueue({ source: "user-text", text: "刷新后继续的新消息", conversationId: "conversation-1" });
  assert.ok(next);
  assert.equal(h.submitted.length, 1);
  assert.notEqual(h.submitted[0].requestId, "server-old-request");
  assert.equal(h.submitted[0].text, "刷新后继续的新消息");
  assert.notEqual(h.manager.getSnapshot().blockedByUncertainMessageId, null);
  h.manager.dispose();
});
// Reconnect status queries must not delay dispatch of a fresh requestId.
test("connection loss preserves the old uncertain request but does not block a later independent request", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const id = h.manager.enqueue({ source: "user-text", text: "断线请求" });
  const next = h.manager.enqueue({ source: "user-text", text: "后续请求" });
  h.manager.setConnectionState(false);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, id);
  h.manager.setConnectionState(true);
  assert.equal(h.submitted.length, 2);
  assert.equal(h.manager.getSnapshot().activeMessageId, next);
  h.manager.handleBackendEvent(event("request.failed", "late-fail", {
    requestId: "request-1:1", code: "not-run", message: "未执行",
    outcome: "not-executed", retryable: true,
  }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "failed");
  assert.equal(h.manager.getSnapshot().blockedByFailedMessageId, null);
  assert.equal(h.manager.getSnapshot().activeMessageId, next);
  assert.equal(h.submitted.length, 2);
  h.manager.dispose();
});

test("rejects legacy capability and refuses wake notifications in correlated request queue", () => {
  assert.throws(() => createHarness({ capability: {
    mode: "legacy-uncorrelated", reason: "Nestor 0.7.0",
  } }), /requires protocol v1/);
  const h = createHarness();
  assert.equal(h.manager.enqueue({ source: "wake-notification" }), null);
  assert.equal(h.faults[0].code, "delivery.unsupported-intent");
  h.manager.dispose();
});

test("local transport rejection is a known failure and does not leak tracker capacity", () => {
  const h = createHarness({ submit: () => false, maxTrackedRequests: 1 });
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "未接受" });
  h.manager.enqueue({ source: "user-text", text: "下一条" });
  assert.equal(h.manager.getSnapshot().messages[0].state, "failed");
  assert.equal(h.manager.getSnapshot().messages[1].state, "failed");
  h.manager.dispose();
});

test("synchronous accepted and completed events during submit are handled without overlapping dispatch", () => {
  let manager;
  const clock = new FakeClock();
  const sent = [];
  manager = new CorrelatedMessageDeliveryManager({
    capability, maxPendingMessages: 3, maxHistoryMessages: 3, maxTrackedRequests: 3, maxSeenEventIds: 10,
    replyTimeoutMs: 100, now: clock.now, scheduler: clock,
    createRequestId: (() => { let i = 0; return () => `sync-${++i}`; })(),
    submit(request) {
      sent.push(request.requestId);
      manager.handleBackendEvent(event("request.accepted", `${request.requestId}-accepted`, { requestId: request.requestId }));
      manager.handleBackendEvent(event("request.completed", `${request.requestId}-done`, { requestId: request.requestId, finalSequence: -1 }));
      return true;
    },
  });
  manager.setConnectionState(true);
  manager.enqueue({ source: "user-text", text: "同步一" });
  manager.enqueue({ source: "user-text", text: "同步二" });
  assert.deepEqual(sent, ["sync-1:1", "sync-2:2"]);
  assert.equal(manager.getSnapshot().activeMessageId, null);
  assert.equal(manager.getSnapshot().messages.every((message) => message.state === "completed"), true);
  manager.dispose();
});

test("queue capacity and snapshots remain bounded and immutable", () => {
  const h = createHarness({ maxPendingMessages: 1 });
  h.manager.setConnectionState(true);
  const id = h.manager.enqueue({ source: "user-text", text: "第一条" });
  assert.ok(id);
  assert.equal(h.manager.enqueue({ source: "user-text", text: "第二条" }), null);
  const snapshot = h.manager.getSnapshot();
  assert.equal(Object.isFrozen(snapshot.messages), true);
  assert.equal(Object.isFrozen(snapshot.messages[0]), true);
  h.manager.dispose();
});

test("requires a recoverable protocol capability, not only request IDs", () => {
  assert.throws(() => createHarness({ capability: {
    mode: "request-id", protocolVersion: 1, idempotency: true,
    statusQuery: false, eventResume: false,
  } }), /status query or event resume/);
});

test("monotonic request sequence prevents reuse without retaining an unbounded ID set", () => {
  let manager;
  const clock = new FakeClock();
  const submitted = [];
  manager = new CorrelatedMessageDeliveryManager({
    capability, maxPendingMessages: 3, maxHistoryMessages: 3, maxTrackedRequests: 3, maxSeenEventIds: 10,
    replyTimeoutMs: 100, now: clock.now, scheduler: clock,
    createRequestId: () => "same-random-base",
    submit(request) { submitted.push(request); return true; },
  });
  manager.setConnectionState(true);
  manager.enqueue({ source: "user-text", text: "第一条" });
  manager.handleBackendEvent(event("request.completed", "done-1", {
    requestId: "same-random-base:1", finalSequence: -1,
  }));
  manager.enqueue({ source: "user-text", text: "第二条" });
  assert.deepEqual(submitted.map((request) => request.requestId), [
    "same-random-base:1",
    "same-random-base:2",
  ]);
  assert.equal(manager.getSnapshot().messages[1].state, "waiting-reply");
  manager.dispose();
});


test("publishes complete ordered assistant output snapshots to the conversation layer", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "请回答" });
  h.manager.handleBackendEvent(event("assistant.output.delta", "out-1", {
    requestId: "request-1:1", sequence: 1, text: "世界",
  }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "out-0", {
    requestId: "request-1:1", sequence: 0, text: "你好",
  }));
  const latest = h.requestUpdates.at(-1);
  assert.equal(latest.requestId, "request-1:1");
  assert.deepEqual(latest.outputs, [
    { sequence: 0, text: "你好" },
    { sequence: 1, text: "世界" },
  ]);
  h.manager.dispose();
});

test("accepted and partial recovery events keep the old request uncertain while allowing a new request", async () => {
  const h = createHarness({
    recoverRequest: async () => [
      event("request.accepted", "recovered-accepted", { requestId: "request-1:1" }),
      event("assistant.output.delta", "recovered-delta", {
        requestId: "request-1:1", sequence: 0, text: "部分内容",
      }),
    ],
  });
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "第一条" });
  h.manager.enqueue({ source: "user-text", text: "第二条" });
  h.manager.setConnectionState(false);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, first);
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages[0].state, "uncertain");
  assert.equal(snapshot.blockedByUncertainMessageId, first);
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[0].requestId, "request-1:1");
  assert.equal(h.submitted[1].requestId, "request-2:2");
  h.manager.dispose();
});

test("recovery resolves the original request with matching replayed events and never resubmits it", async () => {
  const h = createHarness({
    recoverRequest: async (requestId, afterStreamCursor) => {
      assert.equal(requestId, "request-1:1");
      assert.equal(afterStreamCursor, null);
      return [
        event("request.completed", "replay-done", { requestId, finalSequence: 0 }),
        event("assistant.output.delta", "replay-delta", {
          requestId, sequence: 0, text: "恢复后的完整回复",
        }),
      ];
    },
  });
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "第一条" });
  h.manager.enqueue({ source: "user-text", text: "第二条" });
  h.manager.setConnectionState(false);
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages[0].messageId, first);
  assert.equal(snapshot.messages[0].state, "completed");
  assert.equal(snapshot.blockedByUncertainMessageId, null);
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[1].requestId, "request-2:2");
  h.manager.dispose();
});

test("recovery failure preserves uncertainty without blocking a new independent request", async () => {
  const h = createHarness({ recoverRequest: async () => { throw new Error("status endpoint offline"); } });
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "第一条" });
  h.manager.enqueue({ source: "user-text", text: "第二条" });
  h.manager.setConnectionState(false);
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, first);
  assert.equal(h.manager.getSnapshot().messages[0].state, "uncertain");
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[1].text, "第二条");
  assert.equal(h.faults.some((fault) => fault.code === "delivery.recovery-failed"), true);
  h.manager.dispose();
});

test("recovery isolates events for another request and retains the uncertainty block", async () => {
  const h = createHarness({
    recoverRequest: async () => [
      event("request.completed", "wrong-request", { requestId: "some-other-request", finalSequence: -1 }),
    ],
  });
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "第一条" });
  h.manager.setConnectionState(false);
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, first);
  assert.equal(h.manager.getSnapshot().messages[0].state, "uncertain");
  assert.equal(h.faults.some((fault) => fault.code === "delivery.recovery-request-mismatch"), false);
  assert.equal(h.faults.some((fault) => fault.code === "delivery.unknown-request"), false);
  h.manager.dispose();
});

test("accepted acknowledgement after uncertainty never changes the message to waiting-reply", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "等待确认" });
  h.manager.setConnectionState(false);
  h.manager.handleBackendEvent(event("request.accepted", "late-accepted", { requestId: "request-1:1" }));
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages[0].state, "uncertain");
  assert.equal(snapshot.messages[0].failure.message,
    "Core 已确认接收原请求，但尚未返回完成结果；新请求仍可使用独立 requestId 提交，不会重发原请求。");
  assert.equal(snapshot.blockedByUncertainMessageId, first);
  assert.equal(snapshot.activeMessageId, null);
  h.manager.dispose();
});


test("passes the backend stream cursor, not the event deduplication ID, to recovery", async () => {
  let receivedCursor = "not-called";
  const h = createHarness({
    recoverRequest: async (_requestId, cursor) => { receivedCursor = cursor; return []; },
  });
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "请求" });
  h.manager.handleBackendEvent(event("request.accepted", "event-id-opaque", {
    requestId: "request-1:1", streamCursor: "ordered-cursor-42",
  }));
  h.manager.setConnectionState(false);
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  assert.equal(receivedCursor, "ordered-cursor-42");
  h.manager.dispose();
});


test("terminal delivery history is bounded without evicting pending requests", () => {
  const h = createHarness({ maxPendingMessages: 8, maxHistoryMessages: 2 });
  h.manager.setConnectionState(true);
  for (let index = 1; index <= 4; index += 1) {
    const messageId = h.manager.enqueue({ source: "user-text", text: `消息${index}` });
    assert.ok(messageId);
    h.manager.handleBackendEvent(event("request.completed", `history-done-${index}`, {
      requestId: `request-${index}:${index}`, finalSequence: -1,
    }));
  }
  const snapshot = h.manager.getSnapshot();
  assert.deepEqual(snapshot.messages.map((message) => message.text), ["消息3", "消息4"]);
  assert.equal(snapshot.messages.every((message) => message.state === "completed"), true);
  h.manager.dispose();
});


test("contradictory submit outcomes remain uncertain without blocking a second independent request", () => {
  const clock = new FakeClock();
  const submitted = [];
  let manager;
  manager = new CorrelatedMessageDeliveryManager({
    capability,
    maxPendingMessages: 3,
    maxHistoryMessages: 3,
    maxTrackedRequests: 3,
    maxSeenEventIds: 10,
    replyTimeoutMs: 100,
    now: clock.now,
    scheduler: clock,
    createRequestId: () => "contradictory-submit",
    recoverRequest: async () => [],
    submit(request) {
      submitted.push(request);
      manager.handleBackendEvent(event("request.accepted", "accepted-before-false", {
        requestId: request.requestId,
      }));
      return false;
    },
  });
  manager.setConnectionState(true);
  const first = manager.enqueue({ source: "user-text", text: "结果不明" });
  manager.enqueue({ source: "user-text", text: "不能越过" });
  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.messages[0].messageId, first);
  assert.equal(snapshot.messages[0].state, "uncertain");
  assert.equal(snapshot.blockedByUncertainMessageId, first);
  assert.equal(submitted.length, 2);
  assert.equal(snapshot.messages[1].state, "uncertain");
  manager.dispose();
});

test("recovery accepts a shared ordered stream and isolates other requestIds", async () => {
  const h = createHarness({
    recoverRequest: async (requestId, afterStreamCursor) => {
      h.recoveryCalls.push({ requestId, afterStreamCursor });
      return [
        event("request.accepted", "foreign-accepted", {
          requestId: "another-device-request",
          streamCursor: "cursor-foreign",
        }),
        event("request.completed", "active-completed", {
          requestId,
          finalSequence: -1,
          streamCursor: "cursor-active",
        }),
      ];
    },
  });
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "需要恢复的请求" });
  h.manager.setConnectionState(false);
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();

  assert.equal(h.manager.getSnapshot().messages[0].state, "completed");
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, null);
  assert.equal(h.manager.getSnapshot().messages[0].messageId, first);
  assert.equal(h.faults.some((fault) => fault.code === "delivery.recovery-request-mismatch"), false);
  h.manager.dispose();
});


test("restores more than eight pending requests in stable FIFO order with requestId deduplication", () => {
  const h = createHarness({ maxPendingMessages: 20, maxTrackedRequests: 20 });
  const requests = Array.from({ length: 12 }, (_, index) => ({
    requestId: `persisted-${index + 1}`,
    text: `原始请求${index + 1}`,
    status: "indeterminate",
  }));
  h.manager.restorePending([...requests.slice(0, 6), requests[5], ...requests.slice(6)]);
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.recoveryIncomplete, false);
  assert.deepEqual(snapshot.messages.map(message => message.requestId),
    requests.map(request => request.requestId));
  assert.deepEqual(snapshot.messages.map(message => message.text),
    requests.map(request => request.text));
  assert.equal(h.submitted.length, 0);
  h.manager.dispose();
});

test("fails closed without partially restoring or dispatching when pending recovery exceeds local capacity", () => {
  const h = createHarness({ maxPendingMessages: 2, maxTrackedRequests: 2 });
  h.manager.restorePending([
    { requestId: "persisted-1", text: "第一条", status: "processing" },
    { requestId: "persisted-2", text: "第二条", status: "processing" },
    { requestId: "persisted-3", text: "第三条", status: "processing" },
  ]);
  assert.equal(h.manager.getSnapshot().recoveryIncomplete, true);
  assert.equal(h.manager.getSnapshot().messages.length, 0);
  assert.equal(h.manager.enqueue({ source: "user-text", text: "不能越过" }), null);
  h.manager.setConnectionState(true);
  assert.equal(h.submitted.length, 0);
  assert.equal(h.faults.some(fault => fault.code === "delivery.pending-recovery-capacity"), true);
  h.manager.dispose();
});

test("a nine-request Core recovery backlog fits the 128-slot tracker independently of the 32-message outgoing queue", () => {
  const h = createHarness({ maxPendingMessages: 32, maxTrackedRequests: 128 });
  const requests = Array.from({ length: 9 }, (_, index) => ({
    requestId: `production-capacity-${index + 1}`,
    text: `原始请求${index + 1}`,
    status: "indeterminate",
  }));

  h.manager.restorePending(requests);
  const snapshot = h.manager.getSnapshot();

  assert.equal(snapshot.recoveryIncomplete, false);
  assert.equal(snapshot.messages.length, 9);
  assert.deepEqual(snapshot.messages.map(message => message.requestId),
    requests.map(request => request.requestId));
  assert.deepEqual(snapshot.messages.map(message => message.text),
    requests.map(request => request.text));
  assert.equal(snapshot.blockedByUncertainMessageId, snapshot.messages[0].messageId);
  assert.equal(h.submitted.length, 0, "restore must query the original requests, never create replacement submissions");
  h.manager.dispose();
});

test("restores server-owned pending requests after reload without creating new request IDs", async () => {
  const h = createHarness();
  h.manager.restorePending([
    { requestId: "persisted-1", text: "服务端原请求一", status: "indeterminate" },
    { requestId: "persisted-2", text: "服务端原请求二", status: "processing" },
  ]);
  let snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages.length, 2);
  assert.equal(snapshot.messages[0].requestId, "persisted-1");
  assert.equal(snapshot.messages[1].requestId, "persisted-2");
  assert.equal(snapshot.blockedByUncertainMessageId, snapshot.messages[0].messageId);
  assert.equal(h.submitted.length, 0, "restoration must never submit new request IDs");

  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  assert.deepEqual(h.recoveryCalls.map(call => call.requestId), ["persisted-1", "persisted-2"]);
  h.manager.handleBackendEvent(event("request.completed", "restored-done-1", {
    requestId: "persisted-1", finalSequence: -1,
  }));
  await new Promise(resolve => setTimeout(resolve, 0));
  snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages[0].state, "completed");
  assert.equal(snapshot.blockedByUncertainMessageId, snapshot.messages[1].messageId);
  assert.deepEqual(h.recoveryCalls.map(call => call.requestId), ["persisted-1", "persisted-2"]);
  assert.equal(h.submitted.length, 0);
  h.manager.dispose();
});


test("persists the stable requestId and sending state before the transport is invoked", () => {
  const writes = [];
  let observedState = null;
  const outbox = {
    bindOwner: () => undefined,
    load: () => ({ status: "ok", messages: [] }),
    save: messages => writes.push(messages.map(message => ({ ...message }))),
  };
  const h = createHarness({
    outbox,
    submit: request => {
      observedState = writes.at(-1)?.find(message => message.requestId === request.requestId)?.state ?? null;
      hSubmitted.push(request);
      return true;
    },
  });
  const hSubmitted = h.submitted;
  h.manager.bindOutboxOwner("core-device-a");
  h.manager.setConnectionState(true);
  const id = h.manager.enqueue({ source: "user-text", text: "必须先写入 Outbox" });
  assert.ok(id);
  assert.equal(writes[0][0].state, "queued");
  assert.equal(writes[1][0].state, "sending");
  assert.equal(observedState, "sending");
  assert.equal(hSubmitted[0].requestId, writes[0][0].requestId);
  h.manager.dispose();
});

test("restores an in-flight Outbox record as uncertain and never resubmits it", async () => {
  const stored = [{
    messageId: "local-message-1", requestId: "stable-request-1",
    source: "user-text", text: "刷新前正在提交", state: "sending",
    createdAt: 1000, attemptedAt: 1001, conversationId: "conversation-1",
  }];
  const writes = [];
  const outbox = {
    bindOwner: () => undefined,
    load: () => ({ status: "ok", messages: stored }),
    save: messages => writes.push(messages.map(message => ({ ...message }))),
  };
  const h = createHarness({ outbox });
  h.manager.bindOutboxOwner("core-device-a");
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages.length, 1);
  assert.equal(snapshot.messages[0].state, "uncertain");
  assert.equal(snapshot.messages[0].requestId, "stable-request-1");
  assert.equal(snapshot.blockedByUncertainMessageId, "local-message-1");
  assert.equal(writes[0][0].state, "uncertain");
  h.manager.setConnectionState(true);
  await h.manager.recoverUncertain();
  assert.deepEqual(h.recoveryCalls.map(call => call.requestId), ["stable-request-1"]);
  assert.equal(h.submitted.length, 0);
  h.manager.dispose();
});

test("explicit abandon remains an audited option after a new request has already continued", async () => {
  const h = createHarness({
    abandonDelivery: async (requestId, reason) => ({
      protocolVersion: 1, eventId: "abandon:" + requestId,
      type: "request.delivery-abandoned", requestId,
      action: "abandon_delivery", reason, createdAt: "2026-12-20T00:00:00.000Z",
    }),
  });
  h.manager.restorePending([{ requestId: "old-request", text: "结果未知的旧请求", status: "indeterminate" }]);
  const blockedId = h.manager.getSnapshot().blockedByUncertainMessageId;
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "后续新请求" });
  assert.equal(h.submitted.length, 1);
  assert.equal(h.submitted[0].text, "后续新请求");
  assert.equal(await h.manager.abandonUncertain(blockedId, "用户明确选择放弃等待"), true);
  assert.equal(h.manager.getSnapshot().messages[0].state, "abandoned");
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, null);
  assert.equal(h.submitted.length, 1);
  assert.equal(h.submitted[0].text, "后续新请求");
  assert.notEqual(h.submitted[0].requestId, "old-request");
  h.manager.dispose();
});


test("refuses to reuse an Outbox after its authenticated Core device identity changes", () => {
  const outbox = {
    owner: null,
    bindOwner(owner) {
      if (this.owner && this.owner !== owner) throw new Error("CORE_OUTBOX_OWNER_CHANGED");
      this.owner = owner;
    },
    load: () => ({ status: "ok", messages: [] }),
    save: () => undefined,
  };
  const h = createHarness({ outbox });
  h.manager.bindOutboxOwner("core-device-a");
  h.manager.bindOutboxOwner("core-device-b");
  assert.equal(h.manager.getSnapshot().recoveryIncomplete, true);
  assert.equal(h.submitted.length, 0);
  h.manager.dispose();
});


test("the Core outgoing delivery queue accepts exactly 32 pending messages and rejects the 33rd", () => {
  const h = createHarness({ maxPendingMessages: 32, maxTrackedRequests: 128 });
  h.manager.setConnectionState(true);

  const accepted = Array.from({ length: 32 }, (_, index) =>
    h.manager.enqueue({ source: "user-text", text: `队列消息${index + 1}` }),
  );
  assert.equal(accepted.every(Boolean), true);
  assert.equal(h.submitted.length, 1, "only the head of the FIFO may be active");
  assert.equal(h.manager.getSnapshot().messages.length, 32);
  assert.equal(h.manager.getSnapshot().queuedCount, 31);
  assert.equal(h.manager.enqueue({ source: "user-text", text: "第 33 条消息" }), null);
  assert.equal(h.manager.getSnapshot().messages.length, 32, "rejecting overflow must preserve the original 32 records");
  assert.equal(h.manager.getSnapshot().queuedCount, 31);
  assert.equal(h.faults.at(-1).code, "delivery.queue-full");
  h.manager.dispose();
});

test("the Core recovery tracker restores exactly 128 pending requests in FIFO order", () => {
  const h = createHarness({
    maxPendingMessages: 32,
    maxTrackedRequests: 128,
    maxHistoryMessages: 128,
  });
  const requests = Array.from({ length: 128 }, (_, index) => ({
    requestId: `recovery-capacity-${index + 1}`,
    conversationId: "conversation-capacity",
    sequenceNo: index + 1,
    text: `恢复请求${index + 1}`,
    status: "indeterminate",
  }));

  h.manager.restorePending(requests);
  const snapshot = h.manager.getSnapshot();

  assert.equal(snapshot.recoveryIncomplete, false);
  assert.equal(snapshot.messages.length, 128);
  assert.deepEqual(snapshot.messages.map(message => message.requestId),
    requests.map(request => request.requestId));
  assert.deepEqual(snapshot.messages.map(message => message.text),
    requests.map(request => request.text));
  assert.equal(snapshot.blockedByUncertainMessageId, snapshot.messages[0].messageId);
  assert.equal(h.submitted.length, 0, "restoration must only reconcile original request IDs");
  h.manager.dispose();
});

test("the 129th Core recovery request fails closed without partial restore or dispatch", () => {
  const h = createHarness({
    maxPendingMessages: 32,
    maxTrackedRequests: 128,
    maxHistoryMessages: 128,
  });
  const requests = Array.from({ length: 129 }, (_, index) => ({
    requestId: `recovery-overflow-${index + 1}`,
    text: `超容量恢复请求${index + 1}`,
    status: "indeterminate",
  }));

  h.manager.restorePending(requests);
  const snapshot = h.manager.getSnapshot();

  assert.equal(snapshot.recoveryIncomplete, true);
  assert.equal(snapshot.messages.length, 0, "an over-capacity snapshot must not be partially restored");
  assert.equal(snapshot.blockedByUncertainMessageId, null);
  assert.equal(h.faults.some(fault => fault.code === "delivery.pending-recovery-capacity"), true);
  assert.equal(h.manager.enqueue({ source: "user-text", text: "恢复不完整时的新消息" }), null);
  assert.equal(h.submitted.length, 0, "neither restore nor a later enqueue may dispatch");
  h.manager.dispose();
});


test("reconciles a newer uncertain request even while an older restored request remains indeterminate", async () => {
  let resolveOlderRecovery;
  const olderRecovery = new Promise(resolve => { resolveOlderRecovery = resolve; });
  const recoveryCalls = [];
  const h = createHarness({
    recoverRequest: async (requestId) => {
      recoveryCalls.push(requestId);
      if (requestId === "persisted-old-request") return olderRecovery;
      return [];
    },
  });

  h.manager.restorePending([{
    requestId: "persisted-old-request",
    text: "页面重载前的旧请求",
    status: "indeterminate",
  }]);
  h.manager.setConnectionState(true);
  assert.deepEqual(recoveryCalls, ["persisted-old-request"]);

  const newerMessageId = h.manager.enqueue({
    source: "user-text",
    text: "旧请求仍未知时提交的新请求",
  });
  assert.ok(newerMessageId);
  assert.equal(h.submitted.length, 1);
  const newerRequestId = h.submitted[0].requestId;

  // The newer request times out while the older request's status query is pending.
  h.clock.advanceBy(500);
  assert.equal(
    h.manager.getSnapshot().messages.find(message => message.messageId === newerMessageId).state,
    "uncertain",
  );

  resolveOlderRecovery([]);
  await h.manager.recoverUncertain();

  assert.deepEqual(recoveryCalls, ["persisted-old-request", newerRequestId]);
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages.find(message => message.requestId === "persisted-old-request").state, "uncertain");
  assert.equal(snapshot.messages.find(message => message.requestId === newerRequestId).state, "uncertain");
  assert.equal(snapshot.blockedByUncertainMessageId, snapshot.messages[0].messageId);
  assert.equal(h.submitted.length, 1, "recovery must query original requestIds and never resubmit either message");
  h.manager.dispose();
});
