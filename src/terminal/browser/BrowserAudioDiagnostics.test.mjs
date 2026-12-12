import assert from "node:assert/strict";
import test from "node:test";
import { BrowserAudioDiagnostics } from "./BrowserAudioDiagnostics.ts";

function createFixture() {
  const state = {
    speaking: false,
    playbackActive: false,
    microphoneInputLevelDbfs: null,
    prePlaybackLevelDbfs: null,
    playbackInputLevelDbfs: null,
    microphoneProcessingStatus: "",
    aecDiagnosticEnabled: true,
    aecDiagnosticBusy: false,
    aecDiagnosticSampleRate: 48000,
    aecDiagnosticStatus: "",
  };
  let actual = {
    readyState: "live",
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: 48000,
  };
  const requests = [];
  let flushes = 0;
  const diagnostics = new BrowserAudioDiagnostics(state, {
    microphone: { getAudioTrackDiagnostics: () => actual },
    listening: {
      async reconfigureAudioProcessing(options) {
        requests.push(options);
        actual = { ...actual, ...options };
      },
    },
    wakeWord: { async flush() { flushes += 1; } },
  });
  return { state, diagnostics, requests, get flushes() { return flushes; } };
}

test("records local input level and separates pre-playback baseline from playback average", () => {
  const { state, diagnostics } = createFixture();
  diagnostics.observeFrame(new Float32Array(160).fill(0.1), false);
  diagnostics.beginPlayback();
  const baseline = state.prePlaybackLevelDbfs;
  assert.ok(typeof baseline === "number" && baseline < 0);

  diagnostics.observeFrame(new Float32Array(160).fill(0.2), true);
  diagnostics.endPlayback();
  assert.ok(typeof state.playbackInputLevelDbfs === "number");
  assert.ok(state.playbackInputLevelDbfs > baseline);
  assert.equal(state.microphoneInputLevelDbfs, state.playbackInputLevelDbfs);
});

test("refreshes browser-applied processing settings without exposing device identifiers", () => {
  const { state, diagnostics } = createFixture();
  diagnostics.refreshMicrophoneSettings();
  assert.equal(state.aecDiagnosticEnabled, true);
  assert.equal(state.aecDiagnosticSampleRate, 48000);
  assert.match(state.microphoneProcessingStatus, /AEC 开启/);
  assert.match(state.aecDiagnosticStatus, /48000 Hz/);
});

test("toggles AEC only after flushing wake-word audio and verifies applied settings", async () => {
  const { state, diagnostics, requests, get flushes } = createFixture();
  await diagnostics.toggleAec(false, false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].echoCancellation, false);
  assert.equal(flushes, 2);
  assert.equal(state.aecDiagnosticEnabled, false);
  assert.match(state.aecDiagnosticStatus, /AEC 已确认关闭/);
  assert.equal(state.aecDiagnosticBusy, false);
});

test("does not reconfigure the microphone during speech playback", async () => {
  const { state, diagnostics, requests } = createFixture();
  await diagnostics.toggleAec(true, true);
  assert.equal(requests.length, 0);
  assert.match(state.aecDiagnosticStatus, /播报结束/);
});

test("reports a mismatch when the browser does not apply the requested AEC setting", async () => {
  const { state, diagnostics } = createFixture();
  const original = diagnostics;
  void original;
  // A browser may accept constraints but report a different applied setting.
  const fixture = createFixture();
  const mismatch = new BrowserAudioDiagnostics(fixture.state, {
    microphone: {
      getAudioTrackDiagnostics: () => ({
        readyState: "live",
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
      }),
    },
    listening: { async reconfigureAudioProcessing() {} },
    wakeWord: { async flush() {} },
  });
  await mismatch.toggleAec(false, false);
  assert.match(fixture.state.aecDiagnosticStatus, /本次音轨设置与对照条件不一致/);
});
