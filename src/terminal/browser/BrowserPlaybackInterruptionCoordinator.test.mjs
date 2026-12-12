import assert from "node:assert/strict";
import test from "node:test";
import { BrowserPlaybackInterruptionCoordinator } from "./BrowserPlaybackInterruptionCoordinator.ts";

const createAudioPayload = () => ({ bytes: new TextEncoder().encode("speech").buffer, mimeType: "audio/wav" });

function fixture() {
  const state = {
    continuousListeningStatus: "",
    playbackSpeechCandidateCount: 0,
    playbackSpeechConfirmedCount: 0,
    playbackSpeechPresenceStatus: "",
    lastRecordingAudio: null,
    lastRecordingDurationMs: 0,
    lastRecordingBytes: 0,
    lastRecordingMimeType: "",
    lastRecordingSource: null,
    microphoneStatus: "",
  };
  let interruptions = 0;
  const coordinator = new BrowserPlaybackInterruptionCoordinator(state, () => { interruptions += 1; });
  return { state, coordinator, get interruptions() { return interruptions; } };
}

test("tracks local playback speech observations without interrupting", () => {
  const { state, coordinator, interruptions } = fixture();
  coordinator.observePresence({ candidateAccepted: true, speechDetected: true, durationMs: 1250 });
  assert.equal(state.playbackSpeechCandidateCount, 1);
  assert.equal(state.playbackSpeechConfirmedCount, 1);
  assert.match(state.playbackSpeechPresenceStatus, /Sherpa 检测到语音活动/);
  assert.equal(coordinator.isInterrupting, false);
  assert.equal(interruptions, 0);
});

test("interrupts playback only once for a single handoff", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart();
  value.coordinator.handleSpeechStart();
  assert.equal(value.interruptions, 1);
  assert.equal(value.coordinator.isInterrupting, true);
  assert.match(value.state.continuousListeningStatus, /正在停止桂芬儿播报/);
});

test("preserves the captured interruption audio locally with its source marker", () => {
  const { state, coordinator } = fixture();
  const audio = createAudioPayload();
  coordinator.handleCapturedSegment(audio, 1800);
  assert.equal(state.lastRecordingAudio, audio);
  assert.equal(state.lastRecordingBytes, audio.bytes.byteLength);
  assert.equal(state.lastRecordingDurationMs, 1800);
  assert.equal(state.lastRecordingMimeType, "audio/wav");
  assert.equal(state.lastRecordingSource, "playback-interruption");
  assert.match(state.microphoneStatus, /不会上传 ASR/);
});

test("clears the interruption guard after capture or listener shutdown", () => {
  const { coordinator } = fixture();
  coordinator.handleSpeechStart();
  coordinator.handleCaptureFinished(true);
  assert.equal(coordinator.isInterrupting, false);
  coordinator.handleSpeechStart();
  coordinator.reset();
  assert.equal(coordinator.isInterrupting, false);
});
