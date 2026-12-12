import assert from "node:assert/strict";
import test from "node:test";
import { SpeechInteraction } from "./SpeechInteraction.ts";

const createAudioPayload = (size = 512, mimeType = "audio/wav") => ({ bytes: new ArrayBuffer(size), mimeType });

function createHarness(transcribe, language = "zh") {
  const calls = { requests: [], states: [], processing: [], statuses: [] };
  const port = {
    async transcribe(request) {
      calls.requests.push(request);
      return transcribe(request);
    },
  };
  const callbacks = {
    onStateChange: (state) => calls.states.push(state),
    onProcessingChange: (value) => calls.processing.push(value),
    onStatus: (message) => calls.statuses.push(message),
  };
  return {
    interaction: new SpeechInteraction(port, callbacks, language),
    calls,
  };
}

test("speech interaction uses only the injected ASR port and forwards its request", async () => {
  const audio = createAudioPayload(512, "audio/wav");
  const harness = createHarness(async () => ({
    text: "你好",
    language: "zh",
    duration: 1.2,
    provider: "test-provider",
  }));

  const result = await harness.interaction.recognize(audio, 1200);

  assert.deepEqual(harness.calls.requests, [{ audio, language: "zh" }]);
  assert.deepEqual(result, {
    text: "你好",
    language: "zh",
    duration: 1.2,
    provider: "test-provider",
  });
  assert.equal(harness.interaction.currentState, "recognized");
  assert.equal(harness.interaction.isProcessing, false);
});

test("speech recognition requests remain serialized through the injected port", async () => {
  const resolvers = [];
  const harness = createHarness(() => new Promise((resolve) => resolvers.push(resolve)));
  const firstAudio = createAudioPayload(512);
  const secondAudio = new Blob([new Uint8Array(512)]);

  const first = harness.interaction.recognize(firstAudio, 500);
  const second = harness.interaction.recognize(secondAudio, 500);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(harness.calls.requests.length, 1);
  assert.equal(harness.interaction.isProcessing, true);

  resolvers[0]({ text: "第一句", provider: "test-provider" });
  await first;
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(harness.calls.requests.length, 2);
  resolvers[1]({ text: "第二句", provider: "test-provider" });
  const secondResult = await second;

  assert.equal(secondResult?.text, "第二句");
  assert.equal(harness.interaction.isProcessing, false);
  assert.equal(harness.calls.processing.at(-1), false);
});

test("an ASR port failure is reported and propagated without poisoning later requests", async () => {
  let attempts = 0;
  const harness = createHarness(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("temporary ASR failure");
    return { text: "恢复正常", provider: "test-provider" };
  });
  const audio = () => new Blob([new Uint8Array(512)]);

  await assert.rejects(harness.interaction.recognize(audio(), 500), /temporary ASR failure/);
  assert.equal(harness.interaction.currentState, "error");
  assert.match(harness.calls.statuses.at(-1), /temporary ASR failure/);

  const result = await harness.interaction.recognize(audio(), 500);
  assert.equal(result?.text, "恢复正常");
  assert.equal(harness.interaction.currentState, "recognized");
});

test("empty and nearly empty recordings are rejected before reaching the ASR port", async () => {
  const harness = createHarness(async () => {
    throw new Error("ASR port should not be called");
  });

  assert.equal(await harness.interaction.recognize(createAudioPayload(0)), null);
  assert.equal(await harness.interaction.recognize(createAudioPayload(100)), null);
  assert.equal(harness.calls.requests.length, 0);
  assert.equal(harness.interaction.isProcessing, false);
});
