import assert from "node:assert/strict";
import test from "node:test";
import { calculateRmsDbfs } from "./AudioLevelDiagnostics.ts";

test("reports silence at the diagnostic floor", () => {
  assert.equal(calculateRmsDbfs(new Float32Array(128)), -100);
});

test("reports a full-scale constant signal near 0 dBFS", () => {
  assert.ok(Math.abs(calculateRmsDbfs(new Float32Array(128).fill(1))) < 0.001);
});

test("reports a half-scale constant signal near -6 dBFS", () => {
  assert.ok(Math.abs(calculateRmsDbfs(new Float32Array(128).fill(0.5)) - (-6.0206)) < 0.01);
});
