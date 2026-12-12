import assert from "node:assert/strict";
import test from "node:test";
import { BrowserAudioInput } from "./BrowserAudioInput.ts";

class FakeMediaRecorder {
  static isTypeSupported() { return false; }
  state = "inactive";
  mimeType = "audio/webm";
  ondataavailable = null;
  onerror = null;
  onstop = null;
  start() {
    this.state = "recording";
    this.ondataavailable?.({ data: new Blob(["partial-audio"]) });
  }
  stop() {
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
