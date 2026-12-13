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
  let nextRequest = 1;
  const manager = new CorrelatedMessageDeliveryManager({
    capability,
    maxPendingMessages: 5,
    maxTrackedRequests: 5,
    maxSeenEventIds: 20,
    replyTimeoutMs: 500,
    now: clock.now,
    scheduler: clock,
    createRequestId: () => `request-${nextRequest++}`,
    submit: (request) => { submitted.push(request); return true; },
    onFault: (fault) => faults.push(fault),
    onUnsolicited: (event) => unsolicited.push(event),
    onNotificationAccepted: (id) => notifications.push(id),
    ...overrides,
  });
  return { manager, clock, submitted, faults, unsolicited, notifications };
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
  assert.equal(h.submitted[0].requestId, "request-1");
  assert.equal(h.manager.getSnapshot().activeMessageId, first);

  h.manager.handleBackendEvent(event("request.completed", "done-other", {
    requestId: "not-request-1", finalSequence: -1,
  }));
  assert.equal(h.manager.getSnapshot().activeMessageId, first);
  h.manager.handleBackendEvent(event("request.completed", "done-1", {
    requestId: "request-1", finalSequence: 1,
  }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "waiting-reply");
  h.manager.handleBackendEvent(event("assistant.output.delta", "delta-1", {
    requestId: "request-1", sequence: 1, text: "乙",
  }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "delta-0", {
    requestId: "request-1", sequence: 0, text: "甲",
  }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "completed");
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[1].text, "第二条");
  assert.equal(h.manager.getSnapshot().activeMessageId, second);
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
  h.manager.handleBackendEvent(event("request.completed", "done", { requestId: "request-1", finalSequence: 2 }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "d0", { requestId: "request-1", sequence: 0, text: "A" }));
  h.manager.handleBackendEvent(event("assistant.output.delta", "d2", { requestId: "request-1", sequence: 2, text: "C" }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "waiting-reply");
  assert.equal(h.manager.getSnapshot().activeMessageId, h.manager.getSnapshot().messages[0].messageId);
  h.manager.handleBackendEvent(event("assistant.output.delta", "d1", { requestId: "request-1", sequence: 1, text: "B" }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "completed");
  h.manager.dispose();
});

test("request.failed is an explicit terminal failure and allows the next FIFO item", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  h.manager.enqueue({ source: "user-text", text: "会失败" });
  const next = h.manager.enqueue({ source: "user-text", text: "下一条" });
  h.manager.handleBackendEvent(event("request.failed", "failed", {
    requestId: "request-1", code: "tool.error", message: "执行失败",
    outcome: "execution-failed", retryable: false,
  }));
  const snapshot = h.manager.getSnapshot();
  assert.equal(snapshot.messages[0].state, "failed");
  assert.equal(snapshot.activeMessageId, next);
  assert.equal(h.submitted.length, 2);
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

test("timeout blocks later messages; a late matching terminal event resolves the uncertainty", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const first = h.manager.enqueue({ source: "user-text", text: "超时请求" });
  h.manager.enqueue({ source: "user-text", text: "不能越过" });
  h.clock.advanceBy(500);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, first);
  assert.equal(h.submitted.length, 1);
  h.manager.handleBackendEvent(event("request.completed", "late-done", { requestId: "request-1", finalSequence: -1 }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "completed");
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, null);
  assert.equal(h.submitted.length, 2);
  h.manager.dispose();
});

test("connection loss does not trigger retry and a correlated late failure resolves the block", () => {
  const h = createHarness();
  h.manager.setConnectionState(true);
  const id = h.manager.enqueue({ source: "user-text", text: "断线请求" });
  h.manager.enqueue({ source: "user-text", text: "后续请求" });
  h.manager.setConnectionState(false);
  assert.equal(h.manager.getSnapshot().blockedByUncertainMessageId, id);
  h.manager.setConnectionState(true);
  assert.equal(h.submitted.length, 1);
  h.manager.handleBackendEvent(event("request.failed", "late-fail", {
    requestId: "request-1", code: "not-run", message: "未执行",
    outcome: "not-executed", retryable: true,
  }));
  assert.equal(h.manager.getSnapshot().messages[0].state, "failed");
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
    capability, maxPendingMessages: 3, maxTrackedRequests: 3, maxSeenEventIds: 10,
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
  assert.deepEqual(sent, ["sync-1", "sync-2"]);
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

test("never reuses a requestId after its previous request has completed", () => {
  let manager;
  const clock = new FakeClock();
  let submitCount = 0;
  manager = new CorrelatedMessageDeliveryManager({
    capability, maxPendingMessages: 3, maxTrackedRequests: 3, maxSeenEventIds: 10,
    replyTimeoutMs: 100, now: clock.now, scheduler: clock,
    createRequestId: () => "reused-id",
    submit(request) { submitCount += 1; return true; },
  });
  manager.setConnectionState(true);
  manager.enqueue({ source: "user-text", text: "第一条" });
  manager.handleBackendEvent(event("request.completed", "done-1", {
    requestId: "reused-id", finalSequence: -1,
  }));
  manager.enqueue({ source: "user-text", text: "第二条" });
  assert.equal(submitCount, 1);
  assert.equal(manager.getSnapshot().messages[1].state, "queued");
  manager.dispose();
});
