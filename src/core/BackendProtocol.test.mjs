import assert from "node:assert/strict";
import test from "node:test";
import {
  isBackendEvent,
  isBackendRequest,
  isRequestIdCorrelation,
} from "./BackendProtocol.ts";

const base = { protocolVersion: 1, eventId: "event-1" };

test("accepts a valid user request and wake notification as different request types", () => {
  assert.equal(isBackendRequest({
    type: "request.submit",
    protocolVersion: 1,
    requestId: "request-1",
    kind: "user-message",
    text: "打开客厅灯",
  }), true);

  assert.equal(isBackendRequest({
    type: "notification.wake",
    protocolVersion: 1,
    notificationId: "wake-1",
  }), true);
});

test("rejects malformed requests and empty identities or text", () => {
  assert.equal(isBackendRequest(null), false);
  assert.equal(isBackendRequest({ ...base, type: "request.submit", requestId: "", kind: "user-message", text: "你好" }), false);
  assert.equal(isBackendRequest({ ...base, type: "request.submit", requestId: "r1", kind: "user-message", text: " " }), false);
  assert.equal(isBackendRequest({ protocolVersion: 2, type: "notification.wake", notificationId: "w1" }), false);
  assert.equal(isBackendRequest({ protocolVersion: 1, type: "notification.wake", notificationId: "" }), false);
});

test("accepts request lifecycle and ordered output events", () => {
  assert.equal(isBackendEvent({ ...base, type: "request.accepted", requestId: "r1" }), true);
  assert.equal(isBackendEvent({ ...base, type: "assistant.output.delta", requestId: "r1", sequence: 0, text: "你好" }), true);
  assert.equal(isBackendEvent({ ...base, type: "request.completed", requestId: "r1", finalSequence: 0 }), true);
  assert.equal(isBackendEvent({ ...base, type: "request.completed", requestId: "r2", finalSequence: -1 }), true);
});

test("rejects events with missing IDs, invalid sequence numbers or final boundaries", () => {
  assert.equal(isBackendEvent({ ...base, type: "request.accepted", requestId: "" }), false);
  assert.equal(isBackendEvent({ ...base, type: "assistant.output.delta", requestId: "r1", sequence: -1, text: "x" }), false);
  assert.equal(isBackendEvent({ ...base, type: "assistant.output.delta", requestId: "r1", sequence: 0.5, text: "x" }), false);
  assert.equal(isBackendEvent({ ...base, type: "request.completed", requestId: "r1", finalSequence: -2 }), false);
  assert.equal(isBackendEvent({ ...base, type: "request.completed", requestId: "r1", finalSequence: 1.5 }), false);
});

test("accepts definitive failures with explicit execution outcome", () => {
  assert.equal(isBackendEvent({
    ...base,
    type: "request.failed",
    requestId: "r1",
    code: "busy",
    message: "暂时繁忙",
    outcome: "not-executed",
    retryable: true,
  }), true);
  assert.equal(isBackendEvent({
    ...base,
    type: "request.failed",
    requestId: "r1",
    code: "tool.failed",
    message: "工具执行失败",
    outcome: "execution-failed",
    retryable: false,
  }), true);
});

test("rejects ambiguous failure outcomes", () => {
  assert.equal(isBackendEvent({
    ...base,
    type: "request.failed",
    requestId: "r1",
    code: "failed",
    message: "failed",
    outcome: "unknown",
    retryable: true,
  }), false);
});

test("keeps wake notification acknowledgement separate from unsolicited assistant output", () => {
  assert.equal(isBackendEvent({ ...base, type: "notification.accepted", notificationId: "wake-1" }), true);
  assert.equal(isBackendEvent({ ...base, type: "assistant.unsolicited", sequence: 0, text: "我在" }), true);
  assert.equal(isBackendEvent({
    ...base,
    type: "assistant.unsolicited",
    sequence: 1,
    text: "我在",
    causedByNotificationId: "wake-1",
  }), true);
});

test("rejects unsolicited output carrying a request ID or malformed notification cause", () => {
  assert.equal(isBackendEvent({
    ...base,
    type: "assistant.unsolicited",
    sequence: 0,
    text: "我在",
    requestId: "r1",
  }), false);
  assert.equal(isBackendEvent({
    ...base,
    type: "assistant.unsolicited",
    sequence: 0,
    text: "我在",
    causedByNotificationId: "",
  }), false);
});

test("rejects unknown event types and unsupported protocol versions", () => {
  assert.equal(isBackendEvent({ ...base, type: "request.cancelled", requestId: "r1" }), false);
  assert.equal(isBackendEvent({ ...base, protocolVersion: 2, type: "request.accepted", requestId: "r1" }), false);
  assert.equal(isBackendEvent({ type: "request.accepted", requestId: "r1" }), false);
});

test("request-id capability requires protocol v1 and backend idempotency", () => {
  assert.equal(isRequestIdCorrelation({
    mode: "request-id",
    protocolVersion: 1,
    idempotency: true,
    statusQuery: true,
    eventResume: false,
  }), true);

  assert.equal(isRequestIdCorrelation({
    mode: "legacy-uncorrelated",
    reason: "Nestor 0.7.0 does not expose request correlation",
  }), false);

  assert.equal(isRequestIdCorrelation({
    mode: "request-id",
    protocolVersion: 1,
    idempotency: false,
    statusQuery: false,
    eventResume: false,
  }), false);
});
