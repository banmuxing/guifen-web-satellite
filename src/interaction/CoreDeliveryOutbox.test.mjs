import assert from "node:assert/strict";
import test from "node:test";
import { BrowserCoreDeliveryOutbox } from "./CoreDeliveryOutbox.ts";

class FakeStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
}

const message = (overrides = {}) => ({
  messageId: "local-message-1",
  requestId: "stable-request-1",
  source: "user-text",
  conversationId: "conversation-1",
  text: "持久化的原始请求",
  state: "queued",
  createdAt: 1000,
  ...overrides,
});

test("writes and restores the same request identity in a device-scoped journal", () => {
  const storage = new FakeStorage();
  const first = new BrowserCoreDeliveryOutbox(storage, "terminal-a");
  const second = new BrowserCoreDeliveryOutbox(storage, "terminal-b");
  const differentCoreDevice = new BrowserCoreDeliveryOutbox(storage, "terminal-a");
  first.bindOwner("core-device-a");
  second.bindOwner("core-device-a");
  differentCoreDevice.bindOwner("core-device-b");
  first.save([message()]);
  assert.deepEqual(first.load(), { status: "ok", messages: [message()] });
  assert.deepEqual(second.load(), { status: "ok", messages: [] });
  assert.deepEqual(differentCoreDevice.load(), { status: "ok", messages: [] }, "a new Core pairing cannot load another account's local messages");
  const raw = [...storage.values.values()][0];
  assert.equal(raw.includes("authorization"), false);
  assert.equal(raw.includes("device-token"), false);
});

test("converts any persisted in-flight state to uncertain without changing requestId", () => {
  const storage = new FakeStorage();
  const outbox = new BrowserCoreDeliveryOutbox(storage, "terminal-a");
  outbox.bindOwner("core-device-a");
  outbox.save([message({ state: "sending", attemptedAt: 1001 })]);
  const loaded = outbox.load();
  assert.equal(loaded.status, "ok");
  assert.equal(loaded.messages[0].state, "uncertain");
  assert.equal(loaded.messages[0].requestId, "stable-request-1");
  assert.equal(loaded.messages[0].failure.code, "delivery.outbox-recovery");
  outbox.save(loaded.messages);
  assert.equal(JSON.parse([...storage.values.values()][0]).messages[0].state, "uncertain");
});

test("fails closed on corrupt journals and never overwrites the original bytes", () => {
  const storage = new FakeStorage();
  const key = "guifen-core-outbox:v1:terminal-a:core-device-a";
  const corrupt = "{not-json";
  storage.setItem(key, corrupt);
  const outbox = new BrowserCoreDeliveryOutbox(storage, "terminal-a");
  outbox.bindOwner("core-device-a");
  assert.deepEqual(outbox.load(), { status: "invalid", messages: [] });
  assert.equal(storage.getItem(key), corrupt);
});

test("rejects duplicate request identities and oversized records", () => {
  const storage = new FakeStorage();
  const outbox = new BrowserCoreDeliveryOutbox(storage, "terminal-a");
  outbox.bindOwner("core-device-a");
  assert.throws(() => outbox.save([message(), message({ messageId: "local-message-2" })]), /CORE_OUTBOX_DUPLICATE_ID/);
  assert.throws(() => outbox.save([message({ text: "x".repeat(16_001) })]), /CORE_OUTBOX_RECORD_INVALID/);
});

test("rejects invalid device namespaces", () => {
  assert.throws(() => new BrowserCoreDeliveryOutbox(new FakeStorage(), ""), /CORE_OUTBOX_DEVICE_ID_INVALID/);
});
