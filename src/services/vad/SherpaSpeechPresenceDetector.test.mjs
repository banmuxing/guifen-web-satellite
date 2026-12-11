import assert from "node:assert/strict";
import test from "node:test";

import {
  SherpaSpeechPresenceDetector,
  SHERPA_VAD_WINDOW_SIZE,
} from "./SherpaSpeechPresenceDetector.ts";

function createFakeRuntime() {
  const frames = [];
  let detected = false;
  let freed = false;

  return {
    frames,
    get freed() { return freed; },
    acceptWaveform(samples) {
      frames.push(new Float32Array(samples));
      detected = samples.some((sample) => Math.abs(sample) > 0.2);
    },
    isDetected() { return detected; },
    reset() { detected = false; },
    free() { freed = true; },
  };
}

test("buffers incoming 16 kHz audio into exact 512-sample Sherpa windows", async () => {
  const runtime = createFakeRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  await detector.load();

  const first = detector.processAudio(new Float32Array(300).fill(0.01));
  assert.equal(first.processedFrames, 0);
  assert.equal(first.speechDetected, false);

  const second = detector.processAudio(new Float32Array(724).fill(0.01));
  assert.equal(second.processedFrames, 2);
  assert.equal(runtime.frames.length, 2);
  assert.equal(runtime.frames[0].length, SHERPA_VAD_WINDOW_SIZE);
  assert.equal(runtime.frames[1].length, SHERPA_VAD_WINDOW_SIZE);
});

test("reports the runtime speech decision and inference duration", async () => {
  const runtime = createFakeRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  await detector.load();

  const result = detector.processAudio(new Float32Array(512).fill(0.5));
  assert.equal(result.processedFrames, 1);
  assert.equal(result.speechDetected, true);
  assert.ok(result.inferenceDurationMs >= 0);
});

test("supports lower sensitivity thresholds without changing the audio input", async () => {
  const runtime = createFakeRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    threshold: 0.3,
    minSpeechDuration: 0.15,
    minSilenceDuration: 0.3,
    runtimeFactory: async () => runtime,
  });
  await detector.load();

  const samples = new Float32Array(512).fill(0.1);
  detector.processAudio(samples);
  assert.equal(runtime.frames.length, 1);
  assert.deepEqual(runtime.frames[0], samples);
});

test("rejects invalid sensitivity and duration settings", () => {
  assert.throws(() => new SherpaSpeechPresenceDetector({ threshold: 0 }), /threshold/);
  assert.throws(() => new SherpaSpeechPresenceDetector({ threshold: 1 }), /threshold/);
  assert.throws(() => new SherpaSpeechPresenceDetector({ minSpeechDuration: 0 }), /minSpeechDuration/);
  assert.throws(() => new SherpaSpeechPresenceDetector({ minSilenceDuration: -1 }), /minSilenceDuration/);
});

test("reset clears pending samples and resets the runtime", async () => {
  const runtime = createFakeRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  await detector.load();

  detector.processAudio(new Float32Array(200).fill(0.5));
  detector.reset();
  const result = detector.processAudio(new Float32Array(312).fill(0.01));

  assert.equal(result.processedFrames, 0);
  assert.equal(result.speechDetected, false);
});

test("dispose releases the runtime and prevents further processing", async () => {
  const runtime = createFakeRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  await detector.load();

  detector.dispose();

  assert.equal(runtime.freed, true);
  assert.throws(() => detector.processAudio(new Float32Array(512)), /尚未就绪/);
});
