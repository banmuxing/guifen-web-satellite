import assert from "node:assert/strict";
import test from "node:test";
import { ConversationController } from "./ConversationController.ts";

function createHarness() {
  const state = { paired: false, connected: false, sending: false };
  const calls = {
    connected: [],
    paired: [],
    messages: [],
    pairingCodes: [],
    errors: [],
    sent: [],
    wake: 0,
    aborted: false,
  };
  let adapterCallbacks;
  const adapter = {
    connect(signal) {
      signal.addEventListener("abort", () => { calls.aborted = true; });
    },
    sendText(text) { calls.sent.push(text); return true; },
    notifyWakeWithoutCommand() { calls.wake += 1; return true; },
  };
  const controller = new ConversationController(state, (options) => {
    adapterCallbacks = options.callbacks;
    return adapter;
  }, {
    onMessage: (text) => calls.messages.push(text),
    onPairingCode: (code, message) => calls.pairingCodes.push([code, message]),
    onPaired: (value) => calls.paired.push(value),
    onConnectionChange: (value) => calls.connected.push(value),
    onError: (error) => calls.errors.push(error),
  });
  return {
    controller,
    state,
    calls,
    get adapterCallbacks() { return adapterCallbacks; },
  };
}

test("connect creates one backend adapter and reflects pairing/connection state", () => {
  const harness = createHarness();
  const { controller, state, calls } = harness;
  controller.connect("device-1");
  harness.adapterCallbacks.onPaired(true);
  harness.adapterCallbacks.onConnectionChange(true);
  assert.equal(state.paired, true);
  assert.equal(state.connected, true);
  assert.deepEqual(calls.paired, [true]);
  assert.deepEqual(calls.connected, [true]);
  controller.dispose();
});

test("messages and text commands are passed through the backend contract", () => {
  const harness = createHarness();
  const { controller, calls } = harness;
  controller.connect("device-1");
  harness.adapterCallbacks.onMessage("你好");
  assert.equal(controller.sendText("测试消息"), true);
  assert.equal(controller.notifyWakeWithoutCommand(), true);
  assert.deepEqual(calls.messages, ["你好"]);
  assert.deepEqual(calls.sent, ["测试消息"]);
  assert.equal(calls.wake, 1);
  controller.dispose();
});

test("pairing and connection are observed independently from sending", () => {
  const harness = createHarness();
  const { controller, state } = harness;
  const events = [];
  controller.subscribeEvents((event) => events.push(event));

  controller.connect("device-1");
  state.sending = true;
  harness.adapterCallbacks.onPaired(true);
  assert.deepEqual(controller.getSnapshot().state, { paired: true, connected: false });
  assert.equal(state.sending, true);

  harness.adapterCallbacks.onConnectionChange(true);
  assert.deepEqual(controller.getSnapshot().state, { paired: true, connected: true });
  assert.equal(state.sending, true);
  assert.equal(events.length, 2);
  assert.equal(events[0].type, "state-changed");
  assert.equal(events[1].type, "state-changed");
  controller.dispose();
});

test("disconnect clears sending without changing the paired state", () => {
  const harness = createHarness();
  const { controller, state } = harness;
  controller.connect("device-1");
  harness.adapterCallbacks.onPaired(true);
  harness.adapterCallbacks.onConnectionChange(true);
  state.sending = true;

  harness.adapterCallbacks.onConnectionChange(false);

  assert.deepEqual(controller.getSnapshot().state, { paired: true, connected: false });
  assert.equal(state.sending, false);
  controller.dispose();
});

test("adapter callbacks arriving after dispose are ignored", () => {
  const harness = createHarness();
  const { controller, calls, state } = harness;
  const events = [];
  controller.subscribeEvents((event) => events.push(event));
  controller.connect("device-1");
  const callbacks = harness.adapterCallbacks;

  controller.dispose();
  callbacks.onMessage("late message");
  callbacks.onPairingCode("1234", "late pairing");
  callbacks.onPaired(true);
  callbacks.onConnectionChange(true);
  callbacks.onError(new Error("late failure"));

  assert.deepEqual(calls.messages, []);
  assert.deepEqual(calls.pairingCodes, []);
  assert.deepEqual(calls.paired, []);
  assert.deepEqual(calls.connected, []);
  assert.deepEqual(calls.errors, []);
  assert.deepEqual(events, []);
  assert.deepEqual(controller.getSnapshot().state, { paired: false, connected: false });
  assert.equal(state.connected, false);
  assert.equal(controller.sendText("late"), false);
});

test("backend faults are observable and cleared after a successful connection", () => {
  const harness = createHarness();
  const { controller, calls } = harness;
  const events = [];
  controller.subscribeEvents((event) => events.push(event));
  controller.connect("device-1");

  const failure = new Error("backend unavailable");
  harness.adapterCallbacks.onError(failure);

  assert.equal(controller.getSnapshot().fault.code, "backend.connection-failed");
  assert.equal(controller.getSnapshot().fault.message, "backend unavailable");
  assert.equal(events[0].type, "fault-raised");
  assert.deepEqual(calls.errors, [failure]);

  harness.adapterCallbacks.onConnectionChange(true);
  assert.equal(controller.getSnapshot().fault, null);
  assert.equal(events[1].type, "state-changed");
  assert.equal(events[2].type, "fault-cleared");
  controller.dispose();
});

test("dispose aborts the connection and releases observation listeners", () => {
  const harness = createHarness();
  const { controller, calls } = harness;
  let notifications = 0;
  controller.subscribeEvents(() => { notifications += 1; });
  controller.connect("device-1");
  controller.dispose();

  assert.equal(calls.aborted, true);
  assert.equal(controller.sendText("late"), false);
  assert.equal(controller.notifyWakeWithoutCommand(), false);
  harness.adapterCallbacks.onConnectionChange(true);
  assert.equal(notifications, 0);
});
