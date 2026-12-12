import assert from "node:assert/strict";
import test from "node:test";
import { BrowserAudioInput } from "./BrowserAudioInput.ts";

class FakeMediaRecorder {
  static created = 0;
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
    this.onstop?.();
  }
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

    assert.ok(audio instanceof Blob);
    assert.ok(audio.size > 0);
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
