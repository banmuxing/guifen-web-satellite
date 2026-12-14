import assert from "node:assert/strict";
import test from "node:test";
import {
  decidePlaybackInterruption,
  normalizeInterruptionTranscript,
} from "./PlaybackInterruptionDecision.ts";

test("standalone filler sounds do not interrupt playback", () => {
  for (const transcript of ["嗯", "嗯嗯", "啊", "哦", "喔", "呃", "额", "咳", "咳咳", "咳嗽", "咳嗽声", "清嗓", "清嗓子", "唉"]) {
    const decision = decidePlaybackInterruption({ transcript });
    assert.equal(decision.action, "ignore", transcript);
    assert.equal(decision.reason, "filler-only", transcript);
  }
});

test("punctuation and whitespace do not turn a standalone filler into a command", () => {
  const decision = decidePlaybackInterruption({ transcript: "  嗯，…… " });
  assert.equal(decision.action, "ignore");
  assert.equal(decision.normalizedTranscript, "嗯");
});

test("short meaningful commands are not filtered by length", () => {
  for (const transcript of ["停", "等", "等一下", "别说了", "继续"]) {
    const decision = decidePlaybackInterruption({ transcript });
    assert.equal(decision.action, "interrupt", transcript);
    assert.equal(decision.reason, "meaningful-transcript", transcript);
  }
});

test("a filler followed by meaningful content is treated as an interruption", () => {
  const decision = decidePlaybackInterruption({ transcript: "嗯，我知道了" });
  assert.equal(decision.action, "interrupt");
  assert.equal(decision.normalizedTranscript, "嗯我知道了");
});

test("local wake-word detection takes priority even when ASR is empty or filler-only", () => {
  for (const transcript of [undefined, "", "嗯", "啊"]) {
    const decision = decidePlaybackInterruption({
      transcript,
      wakeWordDetected: true,
    });
    assert.equal(decision.action, "interrupt");
    assert.equal(decision.reason, "wake-word");
  }
});

test("empty or missing transcripts do not interrupt without a wake word", () => {
  for (const transcript of [undefined, null, "", "  ，。  "]) {
    const decision = decidePlaybackInterruption({ transcript });
    assert.equal(decision.action, "ignore");
    assert.equal(decision.reason, "non-speech");
  }
});

test("normalization uses Unicode compatibility normalization and removes punctuation", () => {
  assert.equal(normalizeInterruptionTranscript(" Ａ，嗯！ "), "a嗯");
});
