import assert from "node:assert/strict";
import test from "node:test";

import { LocalSpeechPresenceGate } from "./LocalSpeechPresenceGate.ts";
import { SherpaSpeechPresenceDetector } from "./SherpaSpeechPresenceDetector.ts";
import {
  PlaybackSpeechBuffer,
  resolvePlaybackSpeechPresence,
  shouldInterruptPlaybackSpeech,
} from "./PlaybackSpeechPresence.ts";

function createRuntime() {
  let detected = false;
  const frames = [];
  return {
    frames,
    acceptWaveform(samples) {
      frames.push(new Float32Array(samples));
      // Deterministic fake: positive PCM represents a speech-positive model window.
      detected = samples.some((sample) => sample > 0.05);
    },
    isDetected: () => detected,
    reset() {
      detected = false;
      frames.length = 0;
    },
    free() {
      detected = false;
    },
  };
}

test("keeps non-speech candidate segments out of the accepted path", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({ runtimeFactory: async () => runtime });
  const gate = new LocalSpeechPresenceGate(detector);
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.01), 48000, true);
  assert.equal(gate.consumeSegment(), false);
  assert.equal(runtime.frames.length, 1);
});

test("accepts a candidate segment only when the local model detects speech", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({ runtimeFactory: async () => runtime });
  const gate = new LocalSpeechPresenceGate(detector);
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);
});

test("resets the decision for every new RMS segment", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({ runtimeFactory: async () => runtime });
  const gate = new LocalSpeechPresenceGate(detector);
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);

  gate.processFrame(new Float32Array(2048).fill(0.01), 48000, true);
  assert.equal(gate.consumeSegment(), false);
});


test("playback observation reports only completed, accepted local speech candidates", () => {
  let consumed = 0;
  const gate = {
    consumeSegment() {
      consumed += 1;
      return true;
    },
  };
  const incomplete = resolvePlaybackSpeechPresence({
    phase: "speech", rms: 0.1, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: false,
    accepted: false, speechDurationMs: 500,
  }, gate);
  assert.equal(incomplete, null);
  assert.equal(consumed, 0);

  const completed = resolvePlaybackSpeechPresence({
    phase: "silence", rms: 0.001, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: true,
    accepted: true, speechDurationMs: 640,
  }, gate);
  assert.deepEqual(completed, {
    candidateAccepted: true,
    speechDetected: true,
    durationMs: 640,
  });
  assert.equal(consumed, 1);
});

test("playback observation never confirms short candidates or candidates rejected by Sherpa", () => {
  const rejectedBySherpa = resolvePlaybackSpeechPresence({
    phase: "silence", rms: 0.001, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: true,
    accepted: true, speechDurationMs: 500,
  }, { consumeSegment: () => false });
  assert.deepEqual(rejectedBySherpa, {
    candidateAccepted: true,
    speechDetected: false,
    durationMs: 500,
  });

  const tooShort = resolvePlaybackSpeechPresence({
    phase: "silence", rms: 0.001, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: true,
    accepted: false, speechDurationMs: 120,
  }, { consumeSegment: () => true });
  assert.deepEqual(tooShort, {
    candidateAccepted: false,
    speechDetected: false,
    durationMs: 120,
  });
});


test("playback buffer preserves pre-roll and the complete confirmed candidate", () => {
  const buffer = new PlaybackSpeechBuffer(2, 20000);
  const silence = {
    phase: "silence", rms: 0, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: false,
    accepted: false, speechDurationMs: 0,
  };
  buffer.pushFrame(new Float32Array([0.1, 0.2]), silence, 16000, 100);
  const started = buffer.pushFrame(new Float32Array([0.3, 0.4]), {
    ...silence, phase: "speech", speechStarted: true, speechDurationMs: 32,
  }, 16000, 102, 1234);
  assert.equal(started.capturing, true);

  buffer.pushFrame(new Float32Array([0.5, 0.6]), {
    ...silence, phase: "speech", speechDurationMs: 64,
  }, 16000, 104);

  const completed = buffer.pushFrame(new Float32Array([0.7, 0.8]), {
    ...silence, speechEnded: true, accepted: true, speechDurationMs: 500,
  }, 16000, 106);

  assert.equal(completed.capturing, false);
  assert.ok(completed.segment);
  assert.equal(completed.segment.segmentStartedAt, 1234);
  assert.equal(completed.segment.segmentAudioStartSample, 100);
  assert.equal(completed.segment.durationMs, 500);
  assert.deepEqual(
    completed.segment.frames.map((frame) => [...frame].map((sample) => Number(sample.toFixed(5)))),
    [[0.1, 0.2], [0.3, 0.4], [0.5, 0.6], [0.7, 0.8]],
  );
});

test("playback buffer drops overlong candidates and waits for their end before rearming", () => {
  const buffer = new PlaybackSpeechBuffer(0, 10);
  const start = {
    phase: "speech", rms: 0.1, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: true, speechEnded: false,
    accepted: false, speechDurationMs: 1,
  };
  buffer.pushFrame(new Float32Array(6), start, 1000, 0);
  const overflow = buffer.pushFrame(new Float32Array(6), {
    ...start, speechStarted: false, speechDurationMs: 12,
  }, 1000, 6);
  assert.equal(overflow.tooLong, true);
  assert.equal(overflow.capturing, false);

  const ended = buffer.pushFrame(new Float32Array(2), {
    ...start, phase: "silence", speechStarted: false, speechEnded: true,
    accepted: true, speechDurationMs: 12,
  }, 1000, 12);
  assert.equal(ended.segment, null);
  assert.equal(buffer.isCapturing, false);
});

test("playback interruption requires Sherpa confirmation and a sustained active candidate", () => {
  assert.equal(shouldInterruptPlaybackSpeech(false, "speech", 900), false);
  assert.equal(shouldInterruptPlaybackSpeech(true, "silence", 900), false);
  assert.equal(shouldInterruptPlaybackSpeech(true, "speech", 349), false);
  assert.equal(shouldInterruptPlaybackSpeech(true, "speech", 350), true);
});

test("accepts any speech-presence detector implementing the provider contract", async () => {
  let calls = 0;
  let detected = false;
  const detector = {
    async load() {},
    processAudio(samples) {
      calls += 1;
      detected = samples.some((sample) => sample > 0.05);
      return { speechDetected: detected, processedFrames: 1, inferenceDurationMs: 0 };
    },
    reset() { detected = false; },
    dispose() {},
  };
  const gate = new LocalSpeechPresenceGate(detector);
  await gate.load();
  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);
  assert.equal(calls, 1);
  gate.dispose();
});
