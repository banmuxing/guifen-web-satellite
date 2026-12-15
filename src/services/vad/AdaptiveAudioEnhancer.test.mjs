import assert from "node:assert/strict";
import test from "node:test";

import { AdaptiveAudioEnhancer } from "./AdaptiveAudioEnhancer.ts";

test("AGC raises a quiet signal without changing the source buffer", () => {
  const source = new Float32Array(512).fill(0.01);
  const original = source.slice();
  const enhancer = new AdaptiveAudioEnhancer();
  const result = enhancer.process(source);

  assert.ok(result.metrics.appliedGain > 1);
  assert.ok(result.metrics.outputRms > result.metrics.inputRms);
  assert.deepEqual(source, original);
});

test("AGC limits gain and clips output safely", () => {
  const enhancer = new AdaptiveAudioEnhancer({ maxGain: 3 });
  const result = enhancer.process(new Float32Array(512).fill(0.8));

  assert.ok(result.metrics.appliedGain <= 3);
  assert.ok(result.samples.every((sample) => sample >= -1 && sample <= 1));
});

test("noise-gate mode attenuates blocks near its estimated noise floor", () => {
  const enhancer = new AdaptiveAudioEnhancer({ noiseGate: true });
  let result;
  for (let i = 0; i < 30; i += 1) {
    result = enhancer.process(new Float32Array(512).fill(0.0005));
  }

  assert.ok(result.metrics.outputRms < result.metrics.inputRms);
  assert.ok(result.metrics.appliedGain < 1);
});

test("reset restores gain and noise-floor state", () => {
  const enhancer = new AdaptiveAudioEnhancer({ noiseGate: true });
  enhancer.process(new Float32Array(512).fill(0.0005));
  enhancer.reset();
  const result = enhancer.process(new Float32Array(512).fill(0.01));

  assert.equal(result.metrics.noiseFloor, 0.002);
  assert.ok(result.metrics.appliedGain > 1);
});
