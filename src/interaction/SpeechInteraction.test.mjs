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
  const secondAudio = createAudioPayload(512);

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
  const audio = () => createAudioPayload(512);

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


test("ASR observation exposes queue state and emits stable state and fault lifecycle events", async () => {
  let rejectRecognition;
  const harness = createHarness(() => new Promise((resolve, reject) => {
    rejectRecognition = reject;
  }));
  const events = [];
  const unsubscribe = harness.interaction.subscribeEvents((event) => events.push(event));

  const pending = harness.interaction.recognize(createAudioPayload(512), 500);
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(harness.interaction.getSnapshot(), { state: "transcribing", fault: null });

  rejectRecognition(new Error("temporary ASR failure"));
  await assert.rejects(pending, /temporary ASR failure/);

  assert.deepEqual(harness.interaction.getSnapshot(), {
    state: "error",
    fault: { code: "asr.transcription-failed", message: "temporary ASR failure", recoverable: true },
  });
  assert.equal(harness.interaction.isProcessing, false);
  assert.deepEqual(events.map((event) => event.type), ["state-changed", "state-changed", "fault-raised"]);

  unsubscribe();
});

test("ASR observation clears a previous fault after a successful retry", async () => {
  let attempts = 0;
  const harness = createHarness(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("temporary failure");
    return { text: "恢复正常", provider: "test-provider" };
  });
  const events = [];
  harness.interaction.subscribeEvents((event) => events.push(event));

  await assert.rejects(harness.interaction.recognize(createAudioPayload(512), 500));
  const result = await harness.interaction.recognize(createAudioPayload(512), 500);

  assert.equal(result?.text, "恢复正常");
  assert.equal(harness.interaction.getSnapshot().fault, null);
  assert.deepEqual(events.filter((event) => event.type.startsWith("fault-")).map((event) => event.type), [
    "fault-raised",
    "fault-cleared",
  ]);
});

test("recognition forwards AbortSignal and treats an intentional abort as cancellation", async () => {
  let observedSignal;
  const harness = createHarness(async (request) => {
    observedSignal = request.signal;
    return new Promise((resolve, reject) => {
      request.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    });
  });
  const controller = new AbortController();
  const pending = harness.interaction.recognize(createAudioPayload(512), 500, controller.signal);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(observedSignal, controller.signal);
  controller.abort();

  assert.equal(await pending, null);
  assert.equal(harness.interaction.isProcessing, false);
  assert.notEqual(harness.interaction.currentState, "error");
});

test("a recognition cancelled while queued never reaches the ASR provider", async () => {
  let releaseFirst;
  const harness = createHarness((request) => {
    if (harness.calls.requests.length === 1) {
      return new Promise((resolve) => { releaseFirst = resolve; });
    }
    return Promise.resolve({ text: "不应执行", provider: "test-provider" });
  });
  const first = harness.interaction.recognize(createAudioPayload(512), 500);
  await new Promise((resolve) => setImmediate(resolve));
  const controller = new AbortController();
  const second = harness.interaction.recognize(createAudioPayload(512), 500, controller.signal);
  controller.abort();
  releaseFirst({ text: "第一句", provider: "test-provider" });
  await first;
  assert.equal(await second, null);
  assert.equal(harness.calls.requests.length, 1);
});

