import assert from "node:assert/strict";
import test from "node:test";
import { BackendRequestTracker } from "./BackendRequestTracker.ts";

function createTracker(overrides = {}) {
  const updates = [];
  const unsolicited = [];
  const notifications = [];
  const faults = [];
  const tracker = new BackendRequestTracker({
    maxTrackedRequests: 8,
    maxSeenEventIds: 32,
    onRequestUpdate: (request) => updates.push(request),
    onUnsolicited: (event) => unsolicited.push(event),
    onNotificationAccepted: (id) => notifications.push(id),
    onProtocolFault: (fault) => faults.push(fault),
    ...overrides,
  });
  return { tracker, updates, unsolicited, notifications, faults };
}

const event = (type, eventId, fields = {}) => ({
  protocolVersion: 1,
  type,
  eventId,
  ...fields,
});

test("registers independent requests and refuses duplicate IDs or capacity overflow", () => {
  const { tracker, updates } = createTracker({ maxTrackedRequests: 2 });
  assert.equal(tracker.registerRequest("r1"), true);
  assert.equal(tracker.registerRequest("r1"), false);
  assert.equal(tracker.registerRequest("r2"), true);
  assert.equal(tracker.registerRequest("r3"), false);
  assert.equal(updates.length, 2);
  assert.equal(tracker.getRequest("r1")?.status, "submitted");
});

test("accepted acknowledges receipt but does not complete a request", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  assert.equal(tracker.handleEvent(event("request.accepted", "e1", { requestId: "r1" })), "applied");
  assert.equal(tracker.getRequest("r1")?.status, "accepted");
});

test("assembles out-of-order deltas by sequence and completes only after all output arrives", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("assistant.output.delta", "e2", { requestId: "r1", sequence: 1, text: "世界" }));
  tracker.handleEvent(event("request.completed", "e3", { requestId: "r1", finalSequence: 1 }));
  assert.equal(tracker.getRequest("r1")?.status, "awaiting-output");
  tracker.handleEvent(event("assistant.output.delta", "e1", { requestId: "r1", sequence: 0, text: "你好" }));
  assert.equal(tracker.getRequest("r1")?.status, "completed");
  assert.deepEqual(tracker.getRequest("r1")?.outputs, [
    { sequence: 0, text: "你好" },
    { sequence: 1, text: "世界" },
  ]);
});

test("handles completion arriving before all output without inventing missing text", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.completed", "complete", { requestId: "r1", finalSequence: 2 }));
  tracker.handleEvent(event("assistant.output.delta", "delta-0", { requestId: "r1", sequence: 0, text: "A" }));
  tracker.handleEvent(event("assistant.output.delta", "delta-2", { requestId: "r1", sequence: 2, text: "C" }));
  assert.equal(tracker.getRequest("r1")?.status, "awaiting-output");
  assert.deepEqual(tracker.getRequest("r1")?.outputs.map((item) => item.sequence), [0, 2]);
  tracker.handleEvent(event("assistant.output.delta", "delta-1", { requestId: "r1", sequence: 1, text: "B" }));
  assert.equal(tracker.getRequest("r1")?.status, "completed");
});

test("supports a no-text completion with finalSequence -1", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.completed", "done", { requestId: "r1", finalSequence: -1 }));
  assert.equal(tracker.getRequest("r1")?.status, "completed");
  assert.deepEqual(tracker.getRequest("r1")?.outputs, []);
});

test("deduplicates event IDs globally and does not append duplicate output", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  const delta = event("assistant.output.delta", "same-id", { requestId: "r1", sequence: 0, text: "hello" });
  assert.equal(tracker.handleEvent(delta), "applied");
  assert.equal(tracker.handleEvent(delta), "duplicate");
  assert.equal(tracker.getRequest("r1")?.outputs.length, 1);
});

test("rejects two distinct events claiming the same output sequence", () => {
  const { tracker, faults } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("assistant.output.delta", "e1", { requestId: "r1", sequence: 0, text: "first" }));
  assert.equal(tracker.handleEvent(event("assistant.output.delta", "e2", { requestId: "r1", sequence: 0, text: "different" })), "invalid");
  assert.equal(faults.at(-1)?.code, "duplicate-output-sequence");
  assert.equal(tracker.getRequest("r1")?.outputs[0]?.text, "first");
});

test("isolates unknown and late events instead of assigning them to another request", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("new-request");
  assert.equal(tracker.handleEvent(event("request.completed", "late", { requestId: "old-request", finalSequence: -1 })), "unknown-request");
  assert.equal(tracker.getRequest("new-request")?.status, "submitted");
  tracker.handleEvent(event("request.completed", "new-done", { requestId: "new-request", finalSequence: -1 }));
  assert.equal(tracker.handleEvent(event("assistant.output.delta", "late-delta", { requestId: "new-request", sequence: 0, text: "late" })), "terminal-request");
  assert.equal(tracker.getRequest("new-request")?.status, "completed");
});

test("rejects output beyond a declared final boundary", () => {
  const { tracker, faults } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.completed", "done", { requestId: "r1", finalSequence: 0 }));
  assert.equal(tracker.handleEvent(event("assistant.output.delta", "too-late", { requestId: "r1", sequence: 1, text: "x" })), "invalid");
  assert.equal(faults.at(-1)?.code, "output-after-final");
});

test("rejects conflicting completion boundaries", () => {
  const { tracker, faults } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.completed", "done-1", { requestId: "r1", finalSequence: 0 }));
  assert.equal(tracker.handleEvent(event("request.completed", "done-2", { requestId: "r1", finalSequence: 1 })), "invalid");
  assert.equal(faults.at(-1)?.code, "conflicting-completion");
});

test("rejects a failure event after a completion boundary has been declared", () => {
  const { tracker, faults } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.completed", "done", { requestId: "r1", finalSequence: 1 }));
  assert.equal(tracker.handleEvent(event("request.failed", "failed", {
    requestId: "r1",
    code: "late-failure",
    message: "late",
    outcome: "execution-failed",
    retryable: false,
  })), "invalid");
  assert.equal(tracker.getRequest("r1")?.status, "awaiting-output");
  assert.equal(faults.at(-1)?.code, "conflicting-terminal-event");
});

test("records explicit failure outcome and prevents later events from changing it", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.failed", "failed", {
    requestId: "r1",
    code: "tool.failed",
    message: "执行失败",
    outcome: "execution-failed",
    retryable: false,
  }));
  assert.equal(tracker.getRequest("r1")?.status, "failed");
  assert.equal(tracker.getRequest("r1")?.failure?.outcome, "execution-failed");
  assert.equal(tracker.handleEvent(event("request.completed", "late-done", { requestId: "r1", finalSequence: -1 })), "terminal-request");
});

test("keeps unsolicited assistant output and wake acknowledgements outside request tracking", () => {
  const { tracker, unsolicited, notifications } = createTracker();
  tracker.registerRequest("r1");
  assert.equal(tracker.handleEvent(event("assistant.unsolicited", "u1", { sequence: 0, text: "我在" })), "applied");
  assert.equal(tracker.handleEvent(event("notification.accepted", "n1", { notificationId: "wake-1" })), "applied");
  assert.equal(unsolicited.length, 1);
  assert.deepEqual(notifications, ["wake-1"]);
  assert.equal(tracker.getRequest("r1")?.status, "submitted");
});

test("bounds event deduplication history", () => {
  const { tracker } = createTracker({ maxSeenEventIds: 2 });
  tracker.registerRequest("r1");
  const first = event("request.accepted", "e1", { requestId: "r1" });
  tracker.handleEvent(first);
  tracker.handleEvent(event("request.accepted", "e2", { requestId: "r1" }));
  tracker.handleEvent(event("request.accepted", "e3", { requestId: "r1" }));
  assert.equal(tracker.handleEvent(first), "applied");
});

test("only terminal requests can be released and released IDs can be registered again only by caller policy", () => {
  const { tracker } = createTracker({ maxTrackedRequests: 1 });
  tracker.registerRequest("r1");
  assert.equal(tracker.releaseRequest("r1"), false);
  tracker.handleEvent(event("request.completed", "done", { requestId: "r1", finalSequence: -1 }));
  assert.equal(tracker.releaseRequest("r1"), true);
  assert.equal(tracker.getRequest("r1"), null);
  assert.equal(tracker.registerRequest("r2"), true);
});

test("snapshots are immutable and disposal rejects further work", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  const snapshot = tracker.getRequest("r1");
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot?.outputs), true);
  tracker.dispose();
  assert.equal(tracker.registerRequest("r2"), false);
  assert.equal(tracker.handleEvent(event("request.accepted", "e1", { requestId: "r1" })), "invalid");
  assert.equal(tracker.getRequest("r1"), null);
});

test("rejects invalid tracker capacity", () => {
  assert.throws(() => createTracker({ maxTrackedRequests: 0 }), /positive integers/);
});

test("only explicitly unsubmitted requests can be discarded after local transport rejection", () => {
  const { tracker } = createTracker({ maxTrackedRequests: 1 });
  tracker.registerRequest("not-sent");
  assert.equal(tracker.discardUnsubmittedRequest("not-sent"), true);
  assert.equal(tracker.getRequest("not-sent"), null);
  tracker.registerRequest("accepted");
  tracker.handleEvent(event("request.accepted", "accepted-event", { requestId: "accepted" }));
  assert.equal(tracker.discardUnsubmittedRequest("accepted"), false);
  assert.equal(tracker.getRequest("accepted")?.status, "accepted");
});


test("tracks the ordered stream cursor separately from eventId and clears it on dispose", () => {
  const { tracker } = createTracker();
  assert.equal(tracker.getLastSeenStreamCursor(), null);
  tracker.registerRequest("r1");
  tracker.handleEvent(event("request.accepted", "event-uuid-1", {
    requestId: "r1", streamCursor: "cursor-0001",
  }));
  assert.equal(tracker.getLastSeenStreamCursor(), "cursor-0001");
  tracker.handleEvent(event("request.accepted", "event-uuid-1", {
    requestId: "r1", streamCursor: "cursor-0001",
  }));
  assert.equal(tracker.getLastSeenStreamCursor(), "cursor-0001");
  tracker.handleEvent(event("assistant.output.delta", "event-uuid-2", {
    requestId: "r1", sequence: 0, text: "x", streamCursor: "cursor-0002",
  }));
  assert.equal(tracker.getLastSeenStreamCursor(), "cursor-0002");
  tracker.dispose();
  assert.equal(tracker.getLastSeenStreamCursor(), null);
});

test("unrelated request events advance the global stream cursor without changing tracked requests", () => {
  const { tracker } = createTracker();
  tracker.registerRequest("r1");
  assert.equal(tracker.handleEvent(event("request.accepted", "foreign-event", {
    requestId: "r2",
    streamCursor: "cursor-foreign",
  })), "unknown-request");
  assert.equal(tracker.getLastSeenStreamCursor(), "cursor-foreign");
  assert.equal(tracker.getRequest("r1")?.status, "submitted");
  assert.equal(tracker.handleEvent(event("request.accepted", "foreign-event", {
    requestId: "r2",
    streamCursor: "cursor-foreign",
  })), "duplicate");
});



test("records explicit delivery abandonment as a terminal disposition without treating it as failure", () => {
  const { tracker, updates } = createTracker();
  tracker.registerRequest("r-abandoned");
  const result = tracker.handleEvent(event("request.delivery-abandoned", "abandoned-event", {
    requestId: "r-abandoned", action: "abandon_delivery",
    reason: "用户不再等待", createdAt: "2026-12-20T00:00:00.000Z",
  }));
  assert.equal(result, "applied");
  assert.equal(tracker.getRequest("r-abandoned")?.status, "abandoned");
  assert.equal(tracker.releaseRequest("r-abandoned"), true);
  assert.equal(updates.at(-1).status, "abandoned");
});

