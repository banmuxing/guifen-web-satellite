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


class FakeAudioFrameSource {
  isRunning = false;
  sampleRate = 16000;
  callbacks = null;

  async start(callbacks) {
    this.callbacks = callbacks;
    this.isRunning = true;
  }

  async stop() {
    this.callbacks = null;
    this.isRunning = false;
  }

  push(amplitude, timestampMs) {
    this.callbacks?.onFrame({
      samples: new Float32Array(160).fill(amplitude),
      sampleRate: this.sampleRate,
      timestampMs,
    });
  }
}

function createCaptureFixture() {
  const source = new FakeAudioFrameSource();
  const segments = [];
  const audioInput = {
    async acquire() {
      return { frames: source, async release() { await source.stop(); } };
    },
    getState: () => ({ state: "live", recoverable: true }),
    subscribe: () => () => {},
    getDiagnostics: () => ({
      state: "live",
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 16000,
    }),
    configureProcessing() {},
    async dispose() {},
  };
  const speechPresenceGate = {
    isSpeechActive: false,
    async load() {},
    processFrame: () => false,
    consumeSegment: () => true,
    reset() {},
    dispose() {},
  };
  const service = new ContinuousListeningService({
    onSegment: (audio, durationMs, segmentStartedAt, confirmed, startSample, metadata) => {
      segments.push({ audio, durationMs, segmentStartedAt, confirmed, startSample, metadata });
    },
  }, {
    audioInput,
    speechPresenceGate,
    preRollFrames: 0,
    monitor: {
      calibrationDurationMs: 1,
      minimumSpeechRms: 0.01,
      noiseMultiplier: 2,
      startConfirmationFrames: 1,
      silenceDurationMs: 10,
      minimumSpeechDurationMs: 5,
    },
  });
  return { service, source, segments };
}

function pushAcceptedUtterance(source, startAt) {
  source.push(0.001, startAt);
  source.push(0.001, startAt + 2);
  source.push(0.1, startAt + 10);
  source.push(0.001, startAt + 20);
  source.push(0.001, startAt + 31);
}

test("capture metadata uses one session identity and increasing sequence before any async handoff", async () => {
  const { service, source, segments } = createCaptureFixture();
  await service.start();

  pushAcceptedUtterance(source, 0);
  pushAcceptedUtterance(source, 40);

  assert.equal(segments.length, 2);
  const [first, second] = segments.map((segment) => segment.metadata);
  assert.ok(first.captureSessionId);
  assert.equal(first.captureSessionId, second.captureSessionId);
  assert.equal(first.sequence, 0);
  assert.equal(second.sequence, 1);
  assert.equal(first.segmentId, `${first.captureSessionId}:0`);
  assert.equal(second.segmentId, `${second.captureSessionId}:1`);
  assert.equal(first.startedAtMonotonic, 10);
  assert.equal(first.endedAtMonotonic, 31);
  assert.equal(first.durationMs, 10);
  assert.equal(first.speechPresenceConfirmed, true);
  assert.ok(Number.isFinite(first.capturedAtWallClock));
  assert.ok(Object.isFrozen(first));

  await service.stop();
});

test("AEC monitor reconfiguration preserves capture session identity and sequence", async () => {
  const { service, source, segments } = createCaptureFixture();
  await service.start();
  pushAcceptedUtterance(source, 0);
  const originalSessionId = segments[0].metadata.captureSessionId;

  await service.reconfigureAudioProcessing({
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: true,
  });
  pushAcceptedUtterance(source, 100);

  assert.equal(segments.length, 2);
  assert.equal(segments[1].metadata.captureSessionId, originalSessionId);
  assert.equal(segments[1].metadata.sequence, 1);
  assert.equal(segments[1].metadata.startedAtMonotonic, 110);

  await service.stop();
});

test("a new listening lifecycle receives a new session identity and restarts sequence", async () => {
  const { service, source, segments } = createCaptureFixture();
  await service.start();
  pushAcceptedUtterance(source, 0);
  const previousSessionId = segments[0].metadata.captureSessionId;
  await service.stop();

  await service.start();
  pushAcceptedUtterance(source, 100);
  const next = segments[1].metadata;

  assert.notEqual(next.captureSessionId, previousSessionId);
  assert.equal(next.sequence, 0);
  assert.equal(next.segmentId, `${next.captureSessionId}:0`);
  await service.stop();
});


test("playback interruption segments receive the same capture metadata contract", async () => {
  const source = new FakeAudioFrameSource();
  const segments = [];
  const playbackSegments = [];
  const audioInput = {
    async acquire() {
      return { frames: source, async release() { await source.stop(); } };
    },
    getState: () => ({ state: "live", recoverable: true }),
    subscribe: () => () => {},
    getDiagnostics: () => null,
    configureProcessing() {},
    async dispose() {},
  };
  const speechPresenceGate = {
    isSpeechActive: false,
    async load() {},
    processFrame(samples) { return (samples[0] ?? 0) > 0.01; },
    consumeSegment: () => true,
    reset() {},
    dispose() {},
  };
  const service = new ContinuousListeningService({
    onSegment: (...args) => segments.push(args),
    onPlaybackSpeechSegment: (...args) => playbackSegments.push(args),
  }, {
    audioInput,
    speechPresenceGate,
    preRollFrames: 0,
    monitor: {
      calibrationDurationMs: 1,
      minimumSpeechRms: 0.01,
      noiseMultiplier: 2,
      startConfirmationFrames: 1,
      silenceDurationMs: 10,
      minimumSpeechDurationMs: 100,
    },
  });

  await service.start();
  source.push(0.001, 0);
  source.push(0.001, 2);
  await service.suspend();

  source.push(0.1, 10);
  source.push(0.1, 400);
  source.push(0.001, 420);
  source.push(0.001, 431);

  assert.equal(segments.length, 1);
  assert.equal(playbackSegments.length, 1);
  const metadata = segments[0][5];
  assert.equal(metadata.captureSessionId.length > 0, true);
  assert.equal(metadata.sequence, 0);
  assert.equal(metadata.startedAtMonotonic, 10);
  assert.equal(metadata.endedAtMonotonic, 431);
  assert.equal(metadata.speechPresenceConfirmed, true);
  assert.equal(segments[0][0], playbackSegments[0][0]);
  assert.equal(segments[0][1], playbackSegments[0][1]);

  // Capturing the candidate must not leave playback-observation mode while ASR
  // is still pending. Further frames cannot create a second candidate.
  assert.equal(service.currentState, "paused");
  source.push(0.1, 500);
  source.push(0.1, 900);
  source.push(0.001, 920);
  source.push(0.001, 931);
  assert.equal(segments.length, 1);

  service.resolvePlaybackSpeechCandidate();
  assert.equal(service.currentState, "paused");

  await service.stop();
});


test("KWS during a pending playback decision rotates the capture session for the wake command", async () => {
  const source = new FakeAudioFrameSource();
  const segments = [];
  const audioInput = {
    async acquire() {
      return { frames: source, async release() { await source.stop(); } };
    },
    getState: () => ({ state: "live", recoverable: true }),
    subscribe: () => () => {},
    getDiagnostics: () => null,
    configureProcessing() {},
    async dispose() {},
  };
  const speechPresenceGate = {
    isSpeechActive: true,
    async load() {},
    processFrame: () => true,
    consumeSegment: () => true,
    reset() {},
    dispose() {},
  };
  const service = new ContinuousListeningService({
    onSegment: (...args) => segments.push(args),
  }, {
    audioInput,
    speechPresenceGate,
    preRollFrames: 0,
    monitor: {
      calibrationDurationMs: 1,
      minimumSpeechRms: 0.01,
      noiseMultiplier: 2,
      startConfirmationFrames: 1,
      silenceDurationMs: 10,
      minimumSpeechDurationMs: 100,
    },
  });

  await service.start();
  source.push(0.001, 0);
  source.push(0.001, 2);
  await service.suspend();

  source.push(0.1, 10);
  source.push(0.1, 400);
  source.push(0.001, 420);
  source.push(0.001, 431);

  assert.equal(segments.length, 1);
  const previousSessionId = segments[0][5].captureSessionId;
  assert.equal(service.isPlaybackDecisionPending, true);

  service.resumeCaptureAfterWake();
  assert.equal(service.isPlaybackDecisionPending, false);
  await service.resume();

  source.push(0.001, 450);
  source.push(0.1, 500);
  source.push(0.1, 900);
  source.push(0.001, 920);
  source.push(0.001, 931);

  assert.equal(segments.length, 2);
  assert.notEqual(segments[1][5].captureSessionId, previousSessionId);
  assert.equal(segments[1][5].sequence, 0);
  await service.stop();
});
