import assert from "node:assert/strict";
import test from "node:test";
import { ContinuousListeningService } from "./ContinuousListeningService.ts";

function createHarness(acquire = async () => { throw new Error("microphone unavailable"); }) {
  let inputListener = null;
  const calls = { gateReset: 0, gateDisposed: 0, unsubscribed: 0, errors: [] };
  const audioInput = {
    acquire,
    getState: () => ({ state: "idle", recoverable: true }),
    subscribe(listener) {
      inputListener = listener;
      return () => { calls.unsubscribed += 1; };
    },
    getDiagnostics: () => null,
    configureProcessing() {},
    async dispose() {},
  };
  const speechPresenceGate = {
    isSpeechActive: false,
    async load() {},
    processFrame: () => false,
    consumeSegment: () => false,
    reset() { calls.gateReset += 1; },
    dispose() { calls.gateDisposed += 1; },
  };
  const service = new ContinuousListeningService({
    onError: (error) => calls.errors.push(error),
  }, { audioInput, speechPresenceGate });
  const events = [];
  service.subscribeEvents((event) => events.push(event));
  return { service, events, calls, emitInputState: (change) => inputListener?.(change) };
}

test("continuous listening exposes state snapshots and a recoverable start fault", async () => {
  const harness = createHarness();
  await assert.rejects(harness.service.start(), /microphone unavailable/);

  assert.deepEqual(harness.service.getSnapshot(), {
    state: "stopped",
    fault: {
      code: "listening.start-failed",
      message: "microphone unavailable",
      recoverable: true,
    },
    isActive: false,
    suspended: false,
  });
  assert.deepEqual(harness.events.map((event) => event.type), [
    "state-changed",
    "state-changed",
    "fault-raised",
  ]);
  await harness.service.dispose();
  assert.equal(harness.calls.gateDisposed, 1);
});

test("microphone permission faults are observable without changing wake or ASR ownership", async () => {
  const harness = createHarness();
  harness.emitInputState({
    state: "permission-denied",
    reason: "permission-denied",
    recoverable: true,
    message: "麦克风权限被拒绝",
  });

  assert.equal(harness.service.getSnapshot().state, "stopped");
  assert.equal(harness.service.getSnapshot().fault.code, "listening.microphone-permission-denied");
  assert.equal(harness.events.at(-1).type, "fault-raised");
  await harness.service.dispose();
  assert.equal(harness.calls.unsubscribed, 1);
});
