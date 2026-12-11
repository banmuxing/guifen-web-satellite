import assert from "node:assert/strict";
import test from "node:test";

import { VoiceActivityDetector } from "./VoiceActivityDetector.ts";

function frame(amplitude, length = 256) {
  return new Float32Array(length).fill(amplitude);
}

function createDetector(overrides = {}) {
  return new VoiceActivityDetector({
    calibrationDurationMs: 100,
    minimumSpeechRms: 0.01,
    noiseMultiplier: 2.8,
    silenceDurationMs: 100,
    minimumSpeechDurationMs: 200,
    startConfirmationFrames: 2,
    ...overrides,
  });
}

function calibrate(detector, noise = 0.002) {
  detector.processFrame(frame(noise), 0);
  detector.processFrame(frame(noise), 50);
  return detector.processFrame(frame(noise), 100);
}

test("calibrates from the median ambient-noise level", () => {
  const detector = createDetector();

  const result = calibrate(detector);

  assert.equal(result.phase, "silence");
  assert.ok(Math.abs(result.noiseFloor - 0.002) < 0.00001);
  assert.equal(result.speechStarted, false);
  assert.equal(result.speechEnded, false);
});

test("does not start speech for a single loud transient frame", () => {
  const detector = createDetector();
  calibrate(detector);

  const transient = detector.processFrame(frame(0.1), 120);
  const quiet = detector.processFrame(frame(0.002), 140);

  assert.equal(transient.speechStarted, false);
  assert.equal(quiet.speechStarted, false);
  assert.equal(quiet.phase, "silence");
});

test("starts speech after the configured consecutive confirmation frames", () => {
  const detector = createDetector();
  calibrate(detector);

  const first = detector.processFrame(frame(0.1), 120);
  const second = detector.processFrame(frame(0.1), 140);

  assert.equal(first.speechStarted, false);
  assert.equal(second.speechStarted, true);
  assert.equal(second.phase, "speech");
});

test("accepts a speech segment after sufficient speech and trailing silence", () => {
  const detector = createDetector();
  calibrate(detector);

  detector.processFrame(frame(0.1), 120);
  const started = detector.processFrame(frame(0.1), 140);
  assert.equal(started.speechStarted, true);

  for (let timestamp = 160; timestamp <= 380; timestamp += 20) {
    detector.processFrame(frame(0.1), timestamp);
  }

  detector.processFrame(frame(0.002), 400);
  const ended = detector.processFrame(frame(0.002), 500);

  assert.equal(ended.speechEnded, true);
  assert.equal(ended.accepted, true);
  assert.ok(ended.speechDurationMs >= 200);
  assert.equal(ended.phase, "silence");
});

test("rejects a speech segment shorter than the configured minimum", () => {
  const detector = createDetector();
  calibrate(detector);

  detector.processFrame(frame(0.1), 120);
  detector.processFrame(frame(0.1), 140);
  detector.processFrame(frame(0.002), 160);
  const ended = detector.processFrame(frame(0.002), 260);

  assert.equal(ended.speechEnded, true);
  assert.equal(ended.accepted, false);
  assert.ok(ended.speechDurationMs < 200);
});

test("reset returns the detector to calibration", () => {
  const detector = createDetector();
  calibrate(detector);

  detector.reset();

  assert.equal(detector.currentPhase, "calibrating");
  const result = detector.processFrame(frame(0.003), 1000);
  assert.equal(result.phase, "calibrating");
  assert.equal(result.speechStarted, false);
});

test("rejects invalid detector options", () => {
  assert.throws(
    () => createDetector({ noiseAdaptationRate: 0 }),
    /noiseAdaptationRate/,
  );
  assert.throws(
    () => createDetector({ endThresholdRatio: 1 }),
    /endThresholdRatio/,
  );
});

test("resume reset preserves calibrated noise floor without another calibration delay", () => {
  const detector = createDetector();
  calibrate(detector);
  const calibratedNoise = detector.currentNoiseFloor;

  detector.reset({ recalibrate: false });

  assert.equal(detector.currentPhase, "silence");
  assert.equal(detector.currentNoiseFloor, calibratedNoise);
  const result = detector.processFrame(frame(0.1), 1000);
  assert.equal(result.phase, "silence");
  assert.equal(result.speechStarted, false);
  const started = detector.processFrame(frame(0.1), 1020);
  assert.equal(started.speechStarted, true);
});
