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
