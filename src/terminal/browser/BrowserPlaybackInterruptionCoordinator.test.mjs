import assert from "node:assert/strict";
import test from "node:test";
import { BrowserPlaybackInterruptionCoordinator } from "./BrowserPlaybackInterruptionCoordinator.ts";

const createAudioPayload = () => ({ bytes: new TextEncoder().encode("speech").buffer, mimeType: "audio/wav" });

function fixture(options = {}) {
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
  let ducks = 0;
  let restores = 0;
  const coordinator = new BrowserPlaybackInterruptionCoordinator(
    state,
    () => { interruptions += 1; },
    () => { ducks += 1; return options.duckResult ?? true; },
    () => { restores += 1; return true; },
  );
  return {
    state,
    coordinator,
    get interruptions() { return interruptions; },
    get ducks() { return ducks; },
    get restores() { return restores; },
  };
}

test("tracks local playback speech observations without interrupting", () => {
  const value = fixture();
  value.coordinator.observePresence({ candidateAccepted: true, speechDetected: true, durationMs: 1250 });
  assert.equal(value.state.playbackSpeechCandidateCount, 1);
  assert.equal(value.state.playbackSpeechConfirmedCount, 1);
  assert.match(value.state.playbackSpeechPresenceStatus, /Sherpa 检测到语音活动/);
  assert.equal(value.coordinator.isInterrupting, false);
  assert.equal(value.interruptions, 0);
});

test("ducks playback once and waits for a transcript decision before interrupting", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart();
  value.coordinator.handleSpeechStart();
  assert.equal(value.ducks, 1);
  assert.equal(value.interruptions, 0);
  assert.equal(value.coordinator.isInterrupting, true);
  assert.match(value.state.continuousListeningStatus, /暂时降低音量/);

  value.coordinator.handleCaptureFinished(true);
  assert.equal(value.coordinator.isInterrupting, true);
  assert.equal(value.interruptions, 0);

  value.coordinator.resolveCandidate(false);
  assert.equal(value.restores, 1);
  assert.equal(value.interruptions, 0);
  assert.equal(value.coordinator.isInterrupting, false);
});

test("a meaningful transcript stops playback exactly once", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart();
  value.coordinator.resolveCandidate(true);
  value.coordinator.resolveCandidate(true);
  assert.equal(value.interruptions, 1);
  assert.equal(value.restores, 0);
  assert.equal(value.coordinator.isInterrupting, false);
});

test("a candidate that fails to produce a captured segment restores playback", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart();
  value.coordinator.handleCaptureFinished(false);
  assert.equal(value.interruptions, 0);
  assert.equal(value.restores, 1);
  assert.equal(value.coordinator.isInterrupting, false);
});

test("preserves the captured interruption audio locally with its source marker", () => {
  const value = fixture();
  const audio = createAudioPayload();
  value.coordinator.handleCapturedSegment(audio, 1800);
  assert.equal(value.state.lastRecordingAudio, audio);
  assert.equal(value.state.lastRecordingBytes, audio.bytes.byteLength);
  assert.equal(value.state.lastRecordingDurationMs, 1800);
  assert.equal(value.state.lastRecordingMimeType, "audio/wav");
  assert.equal(value.state.lastRecordingSource, "playback-interruption");
  assert.match(value.state.microphoneStatus, /不会上传 ASR/);
});

test("reset restores a ducked source when the listening lifecycle stops", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart();
  value.coordinator.reset();
  assert.equal(value.restores, 1);
  assert.equal(value.coordinator.isInterrupting, false);
});


test("a late decision from an old playback candidate cannot resolve a newer candidate", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart("playback-1:candidate-1");
  assert.equal(value.coordinator.resolveCandidate(false, "playback-1:candidate-1"), true);

  value.coordinator.handleSpeechStart("playback-2:candidate-2");
  assert.equal(value.coordinator.resolveCandidate(true, "playback-1:candidate-1"), false);
  assert.equal(value.interruptions, 0);
  assert.equal(value.coordinator.isInterrupting, true);

  assert.equal(value.coordinator.resolveCandidate(true, "playback-2:candidate-2"), true);
  assert.equal(value.interruptions, 1);
  assert.equal(value.coordinator.isInterrupting, false);
});


test("a pending candidate can duck a replacement playback source", () => {
  const value = fixture();
  value.coordinator.handleSpeechStart("source-1:candidate-1");
  assert.equal(value.ducks, 1);
  assert.equal(value.coordinator.duckCurrentPlayback(), true);
  assert.equal(value.ducks, 2);
  assert.equal(value.coordinator.resolveCandidate(false, "source-1:candidate-1"), true);
  assert.equal(value.restores, 1);
});
