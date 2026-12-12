import test from "node:test";
import assert from "node:assert/strict";
import { SpeechOutput } from "./SpeechOutput.ts";

class FakeAudioContext {
  state = "running";
  destination = {};
  async resume() {}
  async close() { this.state = "closed"; }
  async decodeAudioData() { return {}; }
  createBufferSource() {
    return {
      buffer: null,
      onended: null,
      connect() {},
      start() {},
      stop() { this.onended?.(); },
    };
  }
}

test("interrupt aborts pending TTS synthesis and clears queued speech", async () => {
  const originalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;

  try {
    let capturedSignal;
    let resolveSynthesis;
    const requested = [];
    const provider = {
      id: "test",
      name: "test",
      synthesize(text, signal) {
        requested.push(text);
        capturedSignal = signal;
        return new Promise((resolve, reject) => {
          resolveSynthesis = resolve;
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        });
      },
    };
    const callbacks = {
      onStatus() {},
      onSpeaking() {},
      onEnabled() {},
    };

    const output = new SpeechOutput(provider, callbacks);
    await output.enable();
    output.speak("第一句");
    await new Promise((resolve) => setImmediate(resolve));
    output.speak("第二句");

    output.interrupt();
    assert.equal(capturedSignal.aborted, true);

    resolveSynthesis?.(new ArrayBuffer(0));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(requested, ["第一句"]);

    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});
