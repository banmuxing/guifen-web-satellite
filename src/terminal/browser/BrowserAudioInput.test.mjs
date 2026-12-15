import assert from "node:assert/strict";
import test from "node:test";
import { BrowserAudioInput } from "./BrowserAudioInput.ts";

class FakeMediaRecorder {
  static created = 0;
  static deferStop = false;
  static isTypeSupported() { return false; }
  constructor() { FakeMediaRecorder.created += 1; }
  state = "inactive";
  mimeType = "audio/webm";
  stopCalls = 0;
  ondataavailable = null;
  onerror = null;
  onstop = null;
  start() {
    this.state = "recording";
    this.ondataavailable?.({ data: new Blob(["partial-audio"]) });
  }
  stop() {
    this.stopCalls += 1;
    this.state = "inactive";
    if (!FakeMediaRecorder.deferStop) this.finishStop();
  }
  fail() {
    this.state = "inactive";
    this.onerror?.({});
    if (!FakeMediaRecorder.deferStop) this.finishStop();
  }
  finishStop() { this.onstop?.(); }
}

function withBrowserGlobals(run) {
  const originalWindow = globalThis.window;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalRecorder = globalThis.MediaRecorder;
  globalThis.window = { isSecureContext: true };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({}) } },
  });
  globalThis.MediaRecorder = FakeMediaRecorder;
  return Promise.resolve().then(run).finally(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    if (originalRecorder === undefined) delete globalThis.MediaRecorder;
    else globalThis.MediaRecorder = originalRecorder;
  });
}

test("discards partial manual recording and releases its stream when the microphone track ends", async () => {
  await withBrowserGlobals(async () => {
    const listeners = new Set();
    const stream = { id: "old-stream" };
    let released = 0;
    const events = { captured: [], errors: [], statuses: [], recording: [] };
    const session = {
      async acquire() { return stream; },
      release(value) { assert.equal(value, stream); released += 1; },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      emit(event) { for (const listener of listeners) listener(event); },
    };
    const input = new BrowserAudioInput({
      onStatus: (value) => events.statuses.push(value),
      onRecording: (value) => events.recording.push(value),
      onPlayback() {},
      onAudioCaptured: (...args) => events.captured.push(args),
      onError: (error) => events.errors.push(error),
    }, session);

    await input.startRecording();
    assert.equal(input.isRecording, true);
    session.emit({ reason: "track-ended", message: "麦克风音轨已结束" });

    assert.equal(input.isRecording, false);
    assert.equal(events.captured.length, 0);
    assert.equal(released, 1);
    assert.equal(events.recording.at(-1), false);
    assert.equal(events.errors.length, 1);
    assert.match(events.statuses.join(" "), /中断/);
    await input.dispose();
  });
});

test("unsubscribes from microphone lifecycle events on dispose", async () => {
  await withBrowserGlobals(async () => {
    const listeners = new Set();
    const session = {
      async acquire() { return {}; },
      release() {},
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    };
    const input = new BrowserAudioInput({
      onStatus() {}, onRecording() {}, onPlayback() {}, onAudioCaptured() {}, onError() {},
    }, session);
    assert.equal(listeners.size, 1);
    await input.dispose();
    assert.equal(listeners.size, 0);
  });
});

test("concurrent start requests share one pending microphone acquisition and recorder", async () => {
  await withBrowserGlobals(async () => {
    let resolveAcquire;
    let acquisitions = 0;
    const stream = { id: "shared-stream" };
    const session = {
      acquire() {
        acquisitions += 1;
        return new Promise(resolve => { resolveAcquire = resolve; });
      },
      release() {},
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus() {}, onRecording() {}, onPlayback() {}, onAudioCaptured() {}, onError() {},
    }, session);
    const before = FakeMediaRecorder.created;

    const first = input.startRecording();
    const second = input.startRecording();
    assert.equal(acquisitions, 1);

    resolveAcquire(stream);
    await Promise.all([first, second]);

    assert.equal(FakeMediaRecorder.created - before, 1);
    assert.equal(input.isRecording, true);
    await input.dispose();
  });
});

test("dispose during microphone permission request prevents a late recorder from starting", async () => {
  await withBrowserGlobals(async () => {
    let resolveAcquire;
    let released = 0;
    const stream = { id: "late-stream" };
    const session = {
      acquire() { return new Promise(resolve => { resolveAcquire = resolve; }); },
      release(value) { assert.equal(value, stream); released += 1; },
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus() {}, onRecording() {}, onPlayback() {}, onAudioCaptured() {}, onError() {},
    }, session);
    const before = FakeMediaRecorder.created;

    const starting = input.startRecording();
    const disposing = input.dispose();
    resolveAcquire(stream);

    await assert.rejects(starting, /终端已释放/);
    await disposing;
    assert.equal(FakeMediaRecorder.created - before, 0);
    assert.equal(released, 1);
    assert.equal(input.isRecording, false);
  });
});

test("dispose cancels an active manual recording instead of saving its partial audio", async () => {
  await withBrowserGlobals(async () => {
    const stream = { id: "active-stream" };
    let released = 0;
    const events = { captured: [], errors: [] };
    const session = {
      async acquire() { return stream; },
      release(value) { assert.equal(value, stream); released += 1; },
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus() {}, onRecording() {}, onPlayback() {},
      onAudioCaptured: audio => events.captured.push(audio),
      onError: error => events.errors.push(error),
    }, session);

    await input.startRecording();
    await input.dispose();

    assert.equal(events.captured.length, 0);
    assert.equal(events.errors.length, 0);
    assert.equal(released, 1);
    assert.equal(input.isRecording, false);
    await input.dispose();
  });
});

test("recorder errors discard partial chunks and report the failure only once", async () => {
  await withBrowserGlobals(async () => {
    const stream = { id: "errored-stream" };
    let released = 0;
    const events = { captured: [], errors: [], statuses: [] };
    const session = {
      async acquire() { return stream; },
      release(value) { assert.equal(value, stream); released += 1; },
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus: value => events.statuses.push(value),
      onRecording() {}, onPlayback() {},
      onAudioCaptured: audio => events.captured.push(audio),
      onError: error => events.errors.push(error),
    }, session);

    await input.startRecording();
    const recorder = input.recorder;
    recorder.onerror?.({});
    recorder.onstop?.();

    assert.equal(events.captured.length, 0);
    assert.equal(events.errors.length, 1);
    assert.equal(released, 1);
    assert.equal(input.isRecording, false);
    assert.equal(events.statuses.filter(value => value === "录音失败").length, 1);
    await input.dispose();
  });
});


test("concurrent stop requests share one completion and capture the recording once", async () => {
  await withBrowserGlobals(async () => {
    const stream = { id: "normal-stream" };
    const events = { captured: [], recording: [] };
    const session = {
      async acquire() { return stream; },
      release() {},
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus() {},
      onRecording: value => events.recording.push(value),
      onPlayback() {},
      onAudioCaptured: (...args) => events.captured.push(args),
      onError(error) { throw error; },
    }, session);

    await input.startRecording();
    const recorder = input.recorder;
    const firstStop = input.stopRecording();
    const secondStop = input.stopRecording();

    assert.equal(firstStop, secondStop);
    assert.equal(recorder.stopCalls, 1);
    const audio = await firstStop;

    assert.ok(audio.bytes instanceof ArrayBuffer);
    assert.ok(audio.bytes.byteLength > 0);
    assert.equal(audio.mimeType, "audio/webm");
    assert.equal(events.captured.length, 1);
    assert.equal(events.recording.at(-1), false);
    assert.equal(input.isRecording, false);
    await input.dispose();
  });
});

test("a stopped recording with no audio resolves without submitting an empty blob", async () => {
  await withBrowserGlobals(async () => {
    const statuses = [];
    const session = {
      async acquire() { return { id: "empty-stream" }; },
      release() {},
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus: value => statuses.push(value),
      onRecording() {},
      onPlayback() {},
      onAudioCaptured() { assert.fail("empty recording must not be captured"); },
      onError(error) { throw error; },
    }, session);

    await input.startRecording();
    input.chunks = [];
    const audio = await input.stopRecording();

    assert.equal(audio, null);
    assert.ok(statuses.includes("没有采集到有效音频"));
    await input.dispose();
  });
});


test("a new recording waits for the previous recorder stop event and stream cleanup", async () => {
  await withBrowserGlobals(async () => {
    FakeMediaRecorder.deferStop = true;
    const streams = [{ id: "first-stream" }, { id: "second-stream" }];
    let acquisitions = 0;
    const released = [];
    const captured = [];
    const session = {
      async acquire() { return streams[acquisitions++]; },
      release(stream) { released.push(stream); },
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus() {},
      onRecording() {},
      onPlayback() {},
      onAudioCaptured: audio => captured.push(audio),
      onError(error) { throw error; },
    }, session);

    await input.startRecording();
    const oldRecorder = input.recorder;
    const stopping = input.stopRecording();
    assert.equal(oldRecorder.state, "inactive");

    let restarted = false;
    const restarting = input.startRecording().then(() => { restarted = true; });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(restarted, false);
    assert.equal(acquisitions, 1);
    assert.equal(released.length, 0);

    oldRecorder.finishStop();
    await stopping;
    await restarting;

    assert.equal(acquisitions, 2);
    assert.deepEqual(released, [streams[0]]);
    assert.equal(input.isRecording, true);
    assert.equal(captured.length, 1);

    FakeMediaRecorder.deferStop = false;
    await input.dispose();
    assert.equal(released.length, 2);
    assert.deepEqual(released[1], streams[1]);
  });
});


test("microphone loss during an asynchronous stop is finalized before a retry", async () => {
  await withBrowserGlobals(async () => {
    FakeMediaRecorder.deferStop = true;
    const streams = [{ id: "interrupted-stream" }, { id: "replacement-stream" }];
    const listeners = new Set();
    let acquisitions = 0;
    const released = [];
    const captured = [];
    const errors = [];
    const session = {
      async acquire() { return streams[acquisitions++]; },
      release(stream) { released.push(stream); },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      emit(event) { for (const listener of listeners) listener(event); },
    };
    const input = new BrowserAudioInput({
      onStatus() {},
      onRecording() {},
      onPlayback() {},
      onAudioCaptured: audio => captured.push(audio),
      onError: error => errors.push(error),
    }, session);

    await input.startRecording();
    const oldRecorder = input.recorder;
    const stopping = input.stopRecording();
    session.emit({ reason: "track-ended", message: "麦克风音轨已结束" });

    let restarted = false;
    const restarting = input.startRecording().then(() => { restarted = true; });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(restarted, false);
    assert.equal(acquisitions, 1);
    assert.equal(released.length, 0);

    oldRecorder.finishStop();
    await assert.rejects(stopping, /麦克风音轨已结束/);
    await restarting;

    assert.equal(acquisitions, 2);
    assert.deepEqual(released, [streams[0]]);
    assert.equal(captured.length, 0);
    assert.equal(errors.length, 1);
    assert.equal(input.isRecording, true);

    FakeMediaRecorder.deferStop = false;
    await input.dispose();
    assert.deepEqual(released, streams);
  });
});


test("a late playback promise cannot restore playback after it was stopped", async () => {
  await withBrowserGlobals(async () => {
    const originalAudio = globalThis.Audio;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    let resolvePlay;
    let revoked = 0;
    class FakeAudio {
      paused = true;
      currentTime = 0;
      src = "";
      onended = null;
      onerror = null;
      play() {
        return new Promise(resolve => { resolvePlay = resolve; });
      }
      pause() { this.paused = true; }
    }
    globalThis.Audio = FakeAudio;
    URL.createObjectURL = () => "blob:recording";
    URL.revokeObjectURL = () => { revoked += 1; };
    const playbackStates = [];
    const input = new BrowserAudioInput({
      onStatus() {},
      onRecording() {},
      onPlayback: value => playbackStates.push(value),
      onAudioCaptured() {},
      onError(error) { throw error; },
    }, {
      async acquire() { return {}; },
      release() {},
      subscribe() { return () => {}; },
    });

    try {
      const playing = input.playRecording({ bytes: new TextEncoder().encode("recording").buffer, mimeType: "audio/wav" });
      input.stopPlayback();
      resolvePlay();
      await playing;

      assert.equal(input.isPlaying, false);
      assert.equal(playbackStates.includes(true), false);
      assert.ok(revoked >= 1);
      await input.dispose();
    } finally {
      if (originalAudio === undefined) delete globalThis.Audio;
      else globalThis.Audio = originalAudio;
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});


test("a spontaneous recorder error waits for its stop event before a new recording", async () => {
  await withBrowserGlobals(async () => {
    FakeMediaRecorder.deferStop = true;
    const streams = [{ id: "errored-old-stream" }, { id: "retry-stream" }];
    let acquisitions = 0;
    const released = [];
    const captured = [];
    const errors = [];
    const session = {
      async acquire() { return streams[acquisitions++]; },
      release(stream) { released.push(stream); },
      subscribe() { return () => {}; },
    };
    const input = new BrowserAudioInput({
      onStatus() {},
      onRecording() {},
      onPlayback() {},
      onAudioCaptured: audio => captured.push(audio),
      onError: error => errors.push(error),
    }, session);

    await input.startRecording();
    const oldRecorder = input.recorder;
    oldRecorder.fail();

    assert.equal(input.isRecording, false);
    assert.equal(released.length, 0);
    assert.equal(errors.length, 1);

    let restarted = false;
    const restarting = input.startRecording().then(() => { restarted = true; });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(restarted, false);
    assert.equal(acquisitions, 1);
    assert.equal(released.length, 0);

    oldRecorder.finishStop();
    await restarting;

    assert.equal(acquisitions, 2);
    assert.deepEqual(released, [streams[0]]);
    assert.equal(captured.length, 0);
    assert.equal(errors.length, 1);
    assert.equal(input.isRecording, true);

    FakeMediaRecorder.deferStop = false;
    await input.dispose();
    assert.deepEqual(released, streams);
  });
});
