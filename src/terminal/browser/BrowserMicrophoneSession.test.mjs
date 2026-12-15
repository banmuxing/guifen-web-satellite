import assert from "node:assert/strict";
import test from "node:test";

import { BrowserMicrophoneSession } from "./BrowserMicrophoneSession.ts";

function createStream() {
  const tracks = [{ readyState: "live", stopCalls: 0, stop() { this.stopCalls += 1; this.readyState = "ended"; } }];
  return {
    tracks,
    stream: {
      getAudioTracks: () => tracks,
      getTracks: () => tracks,
    },
  };
}

test("shares one physical stream between concurrent consumers", async () => {
  const fixture = createStream();
  let requests = 0;
  const session = new BrowserMicrophoneSession(async () => {
    requests += 1;
    await Promise.resolve();
    return fixture.stream;
  });

  const [first, second] = await Promise.all([session.acquire(), session.acquire()]);
  assert.equal(first, second);
  assert.equal(requests, 1);
  assert.equal(session.activeUsers, 2);

  session.release();
  assert.equal(fixture.tracks[0].stopCalls, 0);
  assert.equal(session.isActive, true);

  session.release();
  assert.equal(fixture.tracks[0].stopCalls, 1);
  assert.equal(session.isActive, false);
});

test("starts a fresh stream after the final consumer releases the previous one", async () => {
  const fixtures = [createStream(), createStream()];
  let requests = 0;
  const session = new BrowserMicrophoneSession(async () => fixtures[requests++].stream);

  const first = await session.acquire();
  session.release();
  const second = await session.acquire();

  assert.notEqual(first, second);
  assert.equal(requests, 2);
  assert.equal(fixtures[0].tracks[0].stopCalls, 1);
  session.dispose();
  assert.equal(fixtures[1].tracks[0].stopCalls, 1);
});

test("release without a matching lease is harmless", () => {
  const session = new BrowserMicrophoneSession(async () => createStream().stream);
  assert.doesNotThrow(() => session.release());
  assert.equal(session.activeUsers, 0);
});

test("reports browser-applied microphone processing settings without exposing device identifiers", async () => {
  const fixture = createStream();
  fixture.tracks[0].getSettings = () => ({
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: false,
    sampleRate: 48000,
    channelCount: 1,
    deviceId: "private-device-id",
  });
  const session = new BrowserMicrophoneSession(async () => fixture.stream);

  assert.equal(session.getAudioTrackDiagnostics(), null);
  await session.acquire();
  assert.deepEqual(session.getAudioTrackDiagnostics(), {
    readyState: "live",
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: false,
    sampleRate: 48000,
    channelCount: 1,
  });
  session.dispose();
  assert.equal(session.getAudioTrackDiagnostics(), null);
});


test("updates processing constraints only after all microphone leases are released", async () => {
  const requested = [];
  const fixtures = [createStream(), createStream()];
  const session = new BrowserMicrophoneSession(async (constraints) => {
    requested.push(constraints);
    return fixtures[requested.length - 1].stream;
  });

  await session.acquire();
  assert.throws(() => session.setAudioProcessingOptions({
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: true,
  }), /释放当前音频流/);
  session.release();

  session.setAudioProcessingOptions({
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: 48000,
  });
  await session.acquire();
  assert.equal(requested.length, 2);
  assert.deepEqual(requested[1].audio, {
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: 48000,
  });
  session.dispose();
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("dispose cancels a microphone request that has not resolved yet", async () => {
  const pending = createDeferred();
  const fixture = createStream();
  const session = new BrowserMicrophoneSession(() => pending.promise);
  const acquisition = session.acquire();

  session.dispose();
  pending.resolve(fixture.stream);

  await assert.rejects(acquisition, /麦克风申请已取消/);
  assert.equal(fixture.tracks[0].stopCalls, 1);
  assert.equal(session.activeUsers, 0);
  assert.equal(session.isActive, false);
});

test("a stale microphone request cannot clear or replace a newer request after dispose", async () => {
  const oldPending = createDeferred();
  const oldFixture = createStream();
  const newFixture = createStream();
  let requests = 0;
  const session = new BrowserMicrophoneSession(() => {
    requests += 1;
    return requests === 1 ? oldPending.promise : Promise.resolve(newFixture.stream);
  });

  const oldAcquisition = session.acquire();
  session.dispose();
  const newAcquisition = session.acquire();
  const activeStream = await newAcquisition;

  oldPending.resolve(oldFixture.stream);
  await assert.rejects(oldAcquisition, /麦克风申请已取消/);

  assert.equal(activeStream, newFixture.stream);
  assert.equal(session.isActive, true);
  assert.equal(session.activeUsers, 1);
  assert.equal(oldFixture.tracks[0].stopCalls, 1);

  session.dispose();
  assert.equal(newFixture.tracks[0].stopCalls, 1);
});


test("publishes unexpected audio track end while the microphone lease is active", async () => {
  const fixture = createStream();
  const listeners = new Map();
  fixture.tracks[0].addEventListener = (name, listener) => listeners.set(name, listener);
  fixture.tracks[0].removeEventListener = (name) => listeners.delete(name);
  const session = new BrowserMicrophoneSession(async () => fixture.stream);
  const events = [];
  session.subscribe((event) => events.push(event));
  await session.acquire();

  fixture.tracks[0].readyState = "ended";
  listeners.get("ended")?.();

  assert.equal(events.length, 1);
  assert.equal(events[0].reason, "track-ended");
  assert.match(events[0].message, /设备断开|权限/);
  session.dispose();
});

test("publishes permission denial without exposing browser-specific error objects", async () => {
  const session = new BrowserMicrophoneSession(async () => {
    const error = new Error("permission denied");
    error.name = "NotAllowedError";
    throw error;
  });
  const events = [];
  session.subscribe((event) => events.push(event));

  await assert.rejects(() => session.acquire(), { name: "NotAllowedError" });
  assert.equal(events.length, 1);
  assert.equal(events[0].reason, "permission-denied");
});


test("reports devicechange and unregisters the listener on dispose", () => {
  const listeners = new Map();
  const mediaDevices = {
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const session = new BrowserMicrophoneSession(
    async () => createStream().stream,
    undefined,
    mediaDevices,
  );
  const events = [];
  session.subscribe((event) => events.push(event));

  assert.equal(listeners.has("devicechange"), true);
  listeners.get("devicechange")?.();
  assert.equal(events.length, 1);
  assert.equal(events[0].reason, "device-change");

  session.dispose();
  assert.equal(listeners.has("devicechange"), false);
});


test("releasing an ended stream lease cannot decrement or stop a newer stream", async () => {
  const fixtures = [createStream(), createStream()];
  const listeners = [new Map(), new Map()];
  for (let index = 0; index < fixtures.length; index += 1) {
    fixtures[index].tracks[0].addEventListener = (name, listener) => listeners[index].set(name, listener);
    fixtures[index].tracks[0].removeEventListener = (name) => listeners[index].delete(name);
  }
  let requests = 0;
  const session = new BrowserMicrophoneSession(async () => fixtures[requests++].stream);

  const oldStream = await session.acquire();
  fixtures[0].tracks[0].readyState = "ended";
  listeners[0].get("ended")?.();

  const newStream = await session.acquire();
  assert.notEqual(oldStream, newStream);
  assert.equal(session.activeUsers, 2);

  session.release(oldStream);
  assert.equal(session.activeUsers, 1);
  assert.equal(fixtures[1].tracks[0].stopCalls, 0);
  assert.equal(session.isActive, true);

  session.release(newStream);
  assert.equal(session.activeUsers, 0);
  assert.equal(fixtures[1].tracks[0].stopCalls, 1);
});
