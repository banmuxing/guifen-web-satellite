import test from "node:test";
import assert from "node:assert/strict";
import { BrowserAudioInputCapability } from "./BrowserAudioInputCapability.ts";

function createHarness() {
  let activeUsers = 0;
  let disposed = false;
  let releases = 0;
  let stoppedFrames = 0;
  const microphoneListeners = new Set();
  const stream = { marker: "private-media-stream" };
  const microphone = {
    subscribe(listener) { microphoneListeners.add(listener); return () => microphoneListeners.delete(listener); },
    emit(event) { for (const listener of microphoneListeners) listener(event); },
    async acquire() {
      if (disposed) throw new Error("disposed");
      activeUsers += 1;
      return stream;
    },
    release() {
      activeUsers = Math.max(0, activeUsers - 1);
      releases += 1;
    },
    getAudioTrackDiagnostics() {
      return {
        readyState: "live",
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
        channelCount: 1,
      };
    },
    setAudioProcessingOptions() {},
  };
  const capability = new BrowserAudioInputCapability(microphone, (received) => {
    assert.equal(received, stream);
    return {
      isRunning: false,
      sampleRate: 48000,
      async start() {},
      async stop() { stoppedFrames += 1; },
    };
  });
  return {
    capability,
    get activeUsers() { return activeUsers; },
    get releases() { return releases; },
    get stoppedFrames() { return stoppedFrames; },
    set disposed(value) { disposed = value; },
    emitMicrophoneEvent(event) { for (const listener of microphoneListeners) listener(event); },
  };
}

test("audio input capability returns a frame lease without exposing MediaStream", async () => {
  const h = createHarness();
  const lease = await h.capability.acquire();
  assert.equal(typeof lease.frames.start, "function");
  assert.equal("stream" in lease, false);
  assert.equal(h.activeUsers, 1);
  await lease.release();
  assert.equal(h.activeUsers, 0);
  assert.equal(h.releases, 1);
  assert.equal(h.stoppedFrames, 1);
});

test("audio input lease release is idempotent", async () => {
  const h = createHarness();
  const lease = await h.capability.acquire();
  await lease.release();
  await lease.release();
  assert.equal(h.releases, 1);
  assert.equal(h.stoppedFrames, 1);
});

test("audio input diagnostics expose only neutral processing state", () => {
  const h = createHarness();
  assert.deepEqual(h.capability.getDiagnostics(), {
    state: "live",
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: 48000,
    channelCount: 1,
  });
});

test("disposing capability releases all outstanding leases", async () => {
  const h = createHarness();
  await h.capability.acquire();
  await h.capability.acquire();
  await h.capability.dispose();
  assert.equal(h.activeUsers, 0);
  assert.equal(h.releases, 2);
  assert.equal(h.stoppedFrames, 2);
  await assert.rejects(() => h.capability.acquire(), /已释放/);
});


test("publishes platform-neutral device loss state and releases frame leases", async () => {
  const h = createHarness();
  const changes = [];
  h.capability.subscribe((change) => changes.push(change));
  await h.capability.acquire();
  assert.equal(changes[0].state, "requesting");
  assert.equal(changes.at(-1).state, "live");
  h.emitMicrophoneEvent({ reason: "track-ended", message: "device disconnected" });
  await Promise.resolve();
  assert.equal(h.capability.getState().state, "device-lost");
  assert.equal(changes.at(-1).reason, "track-ended");
  assert.equal(h.activeUsers, 0);
  assert.equal(h.stoppedFrames, 1);
});


test("waits for old frame leases to stop before reacquiring after device loss", async () => {
  const h = createHarness();
  const first = await h.capability.acquire();
  h.emitMicrophoneEvent({ reason: "track-ended", message: "device disconnected" });

  const secondPromise = h.capability.acquire();
  await first.release();
  const second = await secondPromise;

  assert.equal(h.stoppedFrames, 1);
  assert.equal(h.activeUsers, 1);
  assert.equal(h.capability.getState().state, "live");
  await second.release();
  assert.equal(h.activeUsers, 0);
});

test("device change is reported without marking a live microphone as lost", async () => {
  const h = createHarness();
  const changes = [];
  h.capability.subscribe((change) => changes.push(change));
  const lease = await h.capability.acquire();

  h.emitMicrophoneEvent({ reason: "device-change", message: "device list changed" });

  assert.equal(h.capability.getState().state, "live");
  assert.equal(h.capability.getState().reason, "device-change");
  assert.equal(changes.at(-1).message, "device list changed");
  assert.equal(h.activeUsers, 1);
  await lease.release();
});


test("publishes idle after the final audio input lease is released", async () => {
  const h = createHarness();
  const lease = await h.capability.acquire();
  assert.equal(h.capability.getState().state, "live");

  await lease.release();

  assert.equal(h.activeUsers, 0);
  assert.equal(h.capability.getState().state, "idle");
});

test("keeps the input live until every concurrent lease is released", async () => {
  const h = createHarness();
  const first = await h.capability.acquire();
  const second = await h.capability.acquire();

  await first.release();
  assert.equal(h.activeUsers, 1);
  assert.equal(h.capability.getState().state, "live");

  await second.release();
  assert.equal(h.activeUsers, 0);
  assert.equal(h.capability.getState().state, "idle");
});

test("does not publish idle while a replacement acquisition is pending", async () => {
  let resolveSecondAcquire;
  let acquisitions = 0;
  let activeUsers = 0;
  const stream = { marker: "shared-stream" };
  const microphone = {
    subscribe() { return () => {}; },
    async acquire() {
      acquisitions += 1;
      if (acquisitions === 1) {
        activeUsers += 1;
        return stream;
      }
      return new Promise((resolve) => {
        resolveSecondAcquire = () => {
          activeUsers += 1;
          resolve(stream);
        };
      });
    },
    release() { activeUsers = Math.max(0, activeUsers - 1); },
    getAudioTrackDiagnostics() { return null; },
    setAudioProcessingOptions() {},
  };
  const capability = new BrowserAudioInputCapability(microphone, () => ({
    isRunning: false,
    sampleRate: 48000,
    async start() {},
    async stop() {},
  }));

  const first = await capability.acquire();
  const replacementPromise = capability.acquire();
  await Promise.resolve();
  assert.equal(acquisitions, 2);

  await first.release();
  assert.equal(capability.getState().state, "requesting");
  assert.equal(activeUsers, 0);

  resolveSecondAcquire();
  const replacement = await replacementPromise;
  assert.equal(capability.getState().state, "live");
  assert.equal(activeUsers, 1);

  await replacement.release();
  assert.equal(capability.getState().state, "idle");
  assert.equal(activeUsers, 0);
});

test("does not create a frame source when microphone acquisition resolves after dispose", async () => {
  let resolveAcquire;
  let releases = 0;
  let frameSourcesCreated = 0;
  const stream = { marker: "late-stream" };
  const microphone = {
    subscribe() { return () => {}; },
    acquire() { return new Promise((resolve) => { resolveAcquire = resolve; }); },
    release(received) {
      assert.equal(received, stream);
      releases += 1;
    },
    getAudioTrackDiagnostics() { return null; },
    setAudioProcessingOptions() {},
  };
  const capability = new BrowserAudioInputCapability(microphone, () => {
    frameSourcesCreated += 1;
    return { isRunning: false, sampleRate: 48000, async start() {}, async stop() {} };
  });

  const acquiring = capability.acquire();
  await Promise.resolve();
  const disposing = capability.dispose();
  resolveAcquire(stream);

  await assert.rejects(acquiring, /已释放/);
  await disposing;
  assert.equal(frameSourcesCreated, 0);
  assert.equal(releases, 1);
  assert.equal(capability.getState().state, "disposed");
});

test("concurrent dispose calls share completion and wait for frame cleanup", async () => {
  let finishStop;
  const microphone = {
    subscribe() { return () => {}; },
    async acquire() { return { marker: "stream" }; },
    release() {},
    getAudioTrackDiagnostics() { return null; },
    setAudioProcessingOptions() {},
  };
  const capability = new BrowserAudioInputCapability(microphone, () => ({
    isRunning: false,
    sampleRate: 48000,
    async start() {},
    stop() { return new Promise((resolve) => { finishStop = resolve; }); },
  }));
  await capability.acquire();

  const firstDispose = capability.dispose();
  const secondDispose = capability.dispose();
  assert.equal(firstDispose, secondDispose);
  await Promise.resolve();
  assert.equal(capability.getState().state, "live");

  finishStop();
  await firstDispose;
  assert.equal(capability.getState().state, "disposed");
});


test("exposes a generic snapshot while preserving the legacy microphone state API", async () => {
  const h = createHarness();
  assert.deepEqual(h.capability.getSnapshot(), { state: "idle", fault: null });

  const legacy = [];
  const events = [];
  h.capability.subscribe((change) => legacy.push(change));
  h.capability.subscribeEvents((event) => events.push(event));

  const lease = await h.capability.acquire();
  assert.deepEqual(h.capability.getSnapshot(), { state: "live", fault: null });
  assert.equal(legacy.at(-1).state, "live");
  assert.deepEqual(events, [
    { type: "state-changed", previousState: "idle", currentState: "requesting" },
    { type: "state-changed", previousState: "requesting", currentState: "live" },
  ]);

  await lease.release();
  assert.equal(h.capability.getSnapshot().state, "idle");
  assert.equal(events.at(-1).type, "state-changed");
});

test("raises and clears a structured microphone fault across device recovery", async () => {
  const h = createHarness();
  const events = [];
  h.capability.subscribeEvents((event) => events.push(event));
  const first = await h.capability.acquire();

  h.emitMicrophoneEvent({ reason: "track-ended", message: "麦克风音轨意外结束" });
  await Promise.resolve();

  assert.deepEqual(h.capability.getSnapshot(), {
    state: "device-lost",
    fault: {
      code: "microphone.track-ended",
      message: "麦克风音轨意外结束",
      recoverable: true,
    },
  });
  assert.ok(events.some((event) => event.type === "fault-raised"
    && event.fault.code === "microphone.track-ended"));

  await first.release();
  const second = await h.capability.acquire();
  assert.equal(h.capability.getSnapshot().fault, null);
  assert.ok(events.some((event) => event.type === "fault-cleared"
    && event.currentState === "requesting"));
  await second.release();
});

test("device-list changes preserve the live state and do not fabricate a fault", async () => {
  const h = createHarness();
  const events = [];
  h.capability.subscribeEvents((event) => events.push(event));
  const lease = await h.capability.acquire();
  const eventCount = events.length;

  h.emitMicrophoneEvent({ reason: "device-change", message: "音频设备列表已变化" });

  assert.equal(h.capability.getSnapshot().state, "live");
  assert.equal(h.capability.getSnapshot().fault, null);
  assert.equal(events.length, eventCount);
  assert.equal(h.capability.getState().reason, "device-change");
  await lease.release();
});

test("event unsubscription prevents further notifications", async () => {
  const h = createHarness();
  const events = [];
  const unsubscribe = h.capability.subscribeEvents((event) => events.push(event));
  unsubscribe();

  const lease = await h.capability.acquire();
  await lease.release();
  assert.deepEqual(events, []);
});
