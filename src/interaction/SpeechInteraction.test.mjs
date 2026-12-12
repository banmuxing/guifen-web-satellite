import assert from "node:assert/strict";
import test from "node:test";
import { SpeechInteraction } from "./SpeechInteraction.ts";

function createCallbacks() {
  const calls = { states: [], processing: [], statuses: [] };
  return {
    calls,
    callbacks: {
      onStateChange: (state) => calls.states.push(state),
      onProcessingChange: (value) => calls.processing.push(value),
      onStatus: (message) => calls.statuses.push(message),
    },
  };
}

const audio = () => new Blob(["x".repeat(512)], { type: "audio/wav" });

test("uses the injected ASR port and returns its normalized result", async () => {
  const { calls, callbacks } = createCallbacks();
  const requests = [];
  const asr = {
    async transcribe(request) {
      requests.push(request);
      return { text: "  你好  ", provider: "fake-asr" };
    },
  };
  const interaction = new SpeechInteraction(asr, callbacks);

  const result = await interaction.recognize(audio(), 500);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].language, "zh");
  assert.equal(result.text, "  你好  ");
  assert.equal(result.provider, "fake-asr");
  assert.deepEqual(calls.states, ["transcribing", "recognized"]);
  assert.deepEqual(calls.processing, [true, false]);
});

test("rejects empty audio without invoking the ASR port", async () => {
  const { callbacks, calls } = createCallbacks();
  let invoked = false;
  const interaction = new SpeechInteraction({
    async transcribe() { invoked = true; return { text: "不应出现", provider: "fake" }; },
  }, callbacks);

  const result = await interaction.recognize(new Blob());

  assert.equal(result, null);
  assert.equal(invoked, false);
  assert.ok(calls.statuses.some((message) => message.includes("录音为空")));
});

test("serializes concurrent recognition requests through the injected port", async () => {
  const { callbacks } = createCallbacks();
  const started = [];
  let releaseFirst;
  const asr = {
    transcribe(request) {
      started.push(request);
      if (started.length === 1) {
        return new Promise((resolve) => {
          releaseFirst = () => resolve({ text: "第一段", provider: "fake" });
        });
      }
      return Promise.resolve({ text: "第二段", provider: "fake" });
    },
  };
  const interaction = new SpeechInteraction(asr, callbacks);

  const first = interaction.recognize(audio(), 500);
  const second = interaction.recognize(audio(), 500);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(started.length, 1);
  releaseFirst();
  const results = await Promise.all([first, second]);

  assert.equal(started.length, 2);
  assert.deepEqual(results.map((result) => result?.text), ["第一段", "第二段"]);
  assert.equal(interaction.isProcessing, false);
});
