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
    state: "live",
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: 48000,
  };
  const requests = [];
  let flushes = 0;
  const diagnostics = new BrowserAudioDiagnostics(state, {
    audioInput: { getDiagnostics: () => actual },
    listening: {
      async reconfigureAudioProcessing(options) {
        requests.push(options);
        actual = { ...actual, ...options };
      },
    },
    wakeWord: { async flush() { flushes += 1; } },
  });
  return { state, diagnostics, requests, setActual(value) { actual = value; }, get flushes() { return flushes; } };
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
  assert.ok(Math.abs(state.microphoneInputLevelDbfs - state.playbackInputLevelDbfs) < 1e-9);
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
  const fixture = createFixture();
  const { state, diagnostics, requests } = fixture;
  await diagnostics.toggleAec(false, false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].echoCancellation, false);
  assert.equal(fixture.flushes, 2);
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
  // A browser may accept constraints but report a different applied setting.
  const fixture = createFixture();
  const mismatch = new BrowserAudioDiagnostics(fixture.state, {
    audioInput: {
      getDiagnostics: () => ({
        state: "live",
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

test("AEC toggle uses actual browser settings rather than stale UI projections", async () => {
  const fixture = createFixture();
  fixture.state.aecDiagnosticEnabled = false;
  fixture.state.aecDiagnosticSampleRate = 44100;

  await fixture.diagnostics.toggleAec(false, false);

  assert.equal(fixture.requests[0].echoCancellation, false);
  assert.equal(fixture.requests[0].sampleRate, 48000);
});

test("does not guess the AEC setting when the browser does not report it", async () => {
  const fixture = createFixture();
  fixture.setActual({
    state: "live",
    echoCancellation: undefined,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: 48000,
  });

  await fixture.diagnostics.toggleAec(false, false);

  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.state.aecDiagnosticEnabled, null);
  assert.match(fixture.state.aecDiagnosticStatus, /未报告当前 AEC 状态/);
});

test("AEC reconfiguration guard is owned internally, not by the UI projection", async () => {
  const state = {
    microphoneInputLevelDbfs: null,
    prePlaybackLevelDbfs: null,
    playbackInputLevelDbfs: null,
    microphoneProcessingStatus: "",
    aecDiagnosticEnabled: true,
    aecDiagnosticBusy: true,
    aecDiagnosticSampleRate: 48000,
    aecDiagnosticStatus: "",
  };
  let releaseFlush;
  const flushGate = new Promise(resolve => { releaseFlush = resolve; });
  let requests = 0;
  const diagnostics = new BrowserAudioDiagnostics(state, {
    audioInput: {
      getDiagnostics: () => ({
        state: "live",
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
      }),
    },
    listening: {
      async reconfigureAudioProcessing() { requests += 1; },
    },
    wakeWord: { async flush() { await flushGate; } },
  });

  const first = diagnostics.toggleAec(false, false);
  state.aecDiagnosticBusy = false;
  await diagnostics.toggleAec(false, false);
  assert.equal(requests, 0);

  releaseFlush();
  await first;
  assert.equal(requests, 1);
});
