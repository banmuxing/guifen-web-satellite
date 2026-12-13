import assert from "node:assert/strict";
import test from "node:test";

import { VoiceActivityMonitor } from "./VoiceActivityMonitor.ts";

class FakeAudioFrameSource {
  isRunning = false;
  sampleRate = 16000;
  callbacks = null;
  starts = 0;
  stops = 0;

  async start(callbacks) {
    this.starts += 1;
    this.callbacks = callbacks;
    this.isRunning = true;
  }

  async stop() {
    this.stops += 1;
    this.callbacks = null;
    this.isRunning = false;
  }

  push(samples, timestampMs) {
    this.callbacks?.onFrame({ samples, sampleRate: this.sampleRate, timestampMs });
  }
}

function frame(amplitude, length = 256) {
  return new Float32Array(length).fill(amplitude);
}

test("consumes injected PCM frames without owning or requesting a microphone", async () => {
  const source = new FakeAudioFrameSource();
  const results = [];
  const monitor = new VoiceActivityMonitor(source, {
    onFrame: (result) => results.push(result),
  }, { calibrationDurationMs: 20 });

  await monitor.start();
  source.push(frame(0.002), 0);
  source.push(frame(0.002), 25);

  assert.equal(source.starts, 1);
  assert.equal(monitor.sampleRate, 16000);
  assert.equal(results.length, 2);
  assert.equal(results[1].phase, "silence");

  await monitor.stop();
  assert.equal(source.stops, 1);
  assert.equal(monitor.sampleRate, null);
});

test("forwards PCM frames and applies Sherpa speech evidence to endpointing", async () => {
  const source = new FakeAudioFrameSource();
  const observed = [];
  const monitor = new VoiceActivityMonitor(source, {
    onAudioFrame: (samples, sampleRate, result) => {
      observed.push({ sampleRate, length: samples.length, phase: result.phase });
      return true;
    },
  }, { calibrationDurationMs: 20 });

  await monitor.start();
  source.push(frame(0.002), 0);
  source.push(frame(0.002), 25);

  assert.deepEqual(observed, [
    { sampleRate: 16000, length: 256, phase: "calibrating" },
    { sampleRate: 16000, length: 256, phase: "silence" },
  ]);
  await monitor.stop();
});

test("uses the PCM frame clock for Sherpa speech-evidence endpointing", async () => {
  const source = new FakeAudioFrameSource();
  const ended = [];
  const monitor = new VoiceActivityMonitor(source, {
    onAudioFrame: (samples) => samples[0] > 0.01,
    onSpeechEnd: (result) => ended.push(result),
  }, {
    calibrationDurationMs: 10,
    minimumSpeechRms: 0.01,
    noiseMultiplier: 2,
    minimumSpeechDurationMs: 20,
    startConfirmationFrames: 1,
    confirmedSpeechSilenceDurationMs: 50,
    unconfirmedSpeechSilenceDurationMs: 50,
  });

  monitor.setSpeechEvidenceEndpointing(true);
  await monitor.start();
  source.push(frame(0.002), 0);
  source.push(frame(0.002), 20);
  source.push(frame(0.1), 40);
  source.push(frame(0.1), 60);
  source.push(frame(0.002), 80);
  source.push(frame(0.002), 100);
  source.push(frame(0.002), 120);

  assert.equal(ended.length, 0);
  source.push(frame(0.002), 140);
  assert.equal(ended.length, 1);
  assert.equal(ended[0].speechEnded, true);

  await monitor.stop();
});


test("forwards the original monotonic frame timestamp to audio-frame observers", async () => {
  const source = new FakeAudioFrameSource();
  const timestamps = [];
  const monitor = new VoiceActivityMonitor(source, {
    onAudioFrame: (_samples, _sampleRate, _result, timestampMs) => {
      timestamps.push(timestampMs);
    },
  }, { calibrationDurationMs: 20 });

  await monitor.start();
  source.push(frame(0.002), 12.5);
  source.push(frame(0.002), 37.25);

  assert.deepEqual(timestamps, [12.5, 37.25]);
  await monitor.stop();
});
