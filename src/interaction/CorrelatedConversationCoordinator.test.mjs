import assert from "node:assert/strict";
import test from "node:test";
import { CorrelatedConversationCoordinator } from "./CorrelatedConversationCoordinator.ts";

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
}

const capability = {
  mode: "request-id",
  protocolVersion: 1,
  idempotency: true,
  statusQuery: true,
  eventResume: true,
};

const event = (type, eventId, fields = {}) => ({
  protocolVersion: 1, type, eventId, ...fields,
});

function createHarness(adapterOverrides = {}, coordinatorOverrides = {}) {
  let callbacks = null;
  const submitted = [];
  const wakeNotifications = [];
  const recoveryCalls = [];
  const errors = [];
  const adapter = {
    capability,
    connect(_signal, nextCallbacks) {
      callbacks = nextCallbacks;
      callbacks.onConnectionChange(true);
    },
    submit(request) {
      submitted.push(request);
      return true;
    },
    async recoverRequest(requestId, afterStreamCursor) {
      recoveryCalls.push({ requestId, afterStreamCursor });
      return [];
    },
    notifyWake(notificationId) {
      wakeNotifications.push(notificationId);
      return true;
    },
    ...adapterOverrides,
  };
  const clock = new FakeClock();
  const coordinator = new CorrelatedConversationCoordinator({
    adapter,
    maxPendingMessages: 5,
    maxHistoryMessages: 5,
    maxTrackedRequests: 5,
    maxSeenEventIds: 20,
    replyTimeoutMs: 500,
    now: clock.now,
    scheduler: clock,
    createRequestId: (() => { let i = 0; return () => `coordinator-${++i}`; })(),
    onError: (error) => errors.push(error),
    ...coordinatorOverrides,
  });
  return {
    coordinator, adapter, submitted, wakeNotifications, recoveryCalls, errors,
    emit: (value) => callbacks?.onEvent(value),
    setConnected: (value) => callbacks?.onConnectionChange(value),
    fail: (error) => callbacks?.onError(error),
  };
}

test("routes finalized text and speech through one correlated FIFO", () => {
  const h = createHarness();
  h.coordinator.connect();
  const first = h.coordinator.enqueueUserText("第一条");
  const second = h.coordinator.enqueueUserSpeech({
    turnId: "turn-1", text: "第二条", state: "finalized",
  });
  assert.ok(first);
  assert.ok(second);
  assert.equal(h.submitted.length, 1);
  assert.equal(h.submitted[0].requestId, "coordinator-1:1");

  h.emit(event("request.completed", "done-1", {
    requestId: "coordinator-1:1", finalSequence: -1,
  }));
  assert.equal(h.coordinator.getSnapshot().messages[0].state, "completed");
  assert.equal(h.submitted.length, 2);
  assert.equal(h.submitted[1].text, "第二条");
  assert.equal(h.coordinator.getSnapshot().activeMessageId, second);
  h.coordinator.dispose();
});

test("wake notifications use a separate channel and cannot complete user requests", () => {
  const accepted = [];
  const h = createHarness({}, { onNotificationAccepted: (id) => accepted.push(id) });
  h.coordinator.connect();
  h.coordinator.enqueueUserText("用户请求");
  assert.equal(h.coordinator.notifyWake("wake-1"), true);
  h.emit(event("notification.accepted", "wake-accepted", { notificationId: "wake-1" }));
  assert.deepEqual(h.wakeNotifications, ["wake-1"]);
  assert.deepEqual(accepted, ["wake-1"]);
  assert.equal(h.coordinator.getSnapshot().messages[0].state, "waiting-reply");
  h.coordinator.dispose();
});

test("reconnect invokes request recovery and releases FIFO only on the matching terminal event", async () => {
  let recoveryCount = 0;
  const h = createHarness({
    async recoverRequest(requestId, afterStreamCursor) {
      recoveryCount += 1;
      return [
        event("request.completed", "recovered-done", { requestId, finalSequence: -1 }),
      ];
    },
  });
  h.coordinator.connect();
  const first = h.coordinator.enqueueUserText("断线中的请求");
  h.coordinator.enqueueUserText("后续请求");
  h.setConnected(false);
  assert.equal(h.coordinator.getSnapshot().blockedByUncertainMessageId, first);
  h.setConnected(true);
  await h.coordinator.recoverUncertain();
  assert.equal(h.coordinator.getSnapshot().messages[0].state, "completed");
  assert.equal(h.coordinator.getSnapshot().blockedByUncertainMessageId, null);
  assert.equal(h.submitted.length, 2);
  assert.equal(recoveryCount, 1);
  h.coordinator.dispose();
});

test("legacy adapters cannot enter strict correlated mode", () => {
  const clock = new FakeClock();
  const h = createHarness();
  h.coordinator.dispose();
  assert.throws(() => new CorrelatedConversationCoordinator({
    adapter: {
      ...h.adapter,
      capability: { mode: "legacy-uncorrelated", reason: "plain text only" },
    },
    maxPendingMessages: 2, maxHistoryMessages: 2, maxTrackedRequests: 2, maxSeenEventIds: 4,
    replyTimeoutMs: 100, now: clock.now, scheduler: clock,
    createRequestId: () => "legacy",
  }), /requires protocol v1/);
});

test("adapter errors mark an active request uncertain and pause later dispatch", () => {
  const h = createHarness();
  h.coordinator.connect();
  const first = h.coordinator.enqueueUserText("正在处理");
  h.coordinator.enqueueUserText("不能越过");
  h.fail(new Error("socket closed"));
  assert.equal(h.coordinator.getSnapshot().blockedByUncertainMessageId, first);
  assert.equal(h.coordinator.getSnapshot().messages[0].state, "uncertain");
  assert.equal(h.submitted.length, 1);
  assert.equal(h.errors.length, 1);
  h.coordinator.dispose();
});
