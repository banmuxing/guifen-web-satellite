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
