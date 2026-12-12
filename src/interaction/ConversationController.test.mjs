import assert from "node:assert/strict";
import test from "node:test";
import { ConversationController } from "./ConversationController.ts";

function createHarness() {
  const state = { paired: false, connected: false, sending: false };
  const calls = { connected: [], paired: [], messages: [], errors: [], sent: [], wake: 0, aborted: false };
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
    onPairingCode: () => {},
    onPaired: (value) => calls.paired.push(value),
    onConnectionChange: (value) => calls.connected.push(value),
    onError: (error) => calls.errors.push(error),
  });
  return { controller, state, calls, get adapterCallbacks() { return adapterCallbacks; } };
}

test("connect creates one backend adapter and reflects pairing/connection state", () => {
  const { controller, state, calls, adapterCallbacks } = createHarness();
  controller.connect("https://example.test", "study", "device-1");
  adapterCallbacks.onPaired(true);
  adapterCallbacks.onConnectionChange(true);
  assert.equal(state.paired, true);
  assert.equal(state.connected, true);
  assert.deepEqual(calls.paired, [true]);
  assert.deepEqual(calls.connected, [true]);
  controller.dispose();
});

test("messages and text commands are passed through the backend contract", () => {
  const { controller, calls, adapterCallbacks } = createHarness();
  controller.connect("https://example.test", "study", "device-1");
  adapterCallbacks.onMessage("你好");
  assert.equal(controller.sendText("测试消息"), true);
  assert.equal(controller.notifyWakeWithoutCommand(), true);
  assert.deepEqual(calls.messages, ["你好"]);
  assert.deepEqual(calls.sent, ["测试消息"]);
  assert.equal(calls.wake, 1);
  controller.dispose();
});

test("disconnect clears sending state and dispose aborts the connection", () => {
  const { controller, state, calls, adapterCallbacks } = createHarness();
  controller.connect("https://example.test", "study", "device-1");
  state.paired = true;
  state.sending = true;
  adapterCallbacks.onConnectionChange(false);
  assert.equal(state.connected, false);
  assert.equal(state.sending, false);
  controller.dispose();
  assert.equal(calls.aborted, true);
  assert.equal(controller.sendText("late"), false);
});
