import assert from "node:assert/strict";
import test from "node:test";
import { WakeWordSessionCoordinator } from "./WakeWordSessionCoordinator.ts";

const createAudioPayload = () => ({ bytes: new TextEncoder().encode("audio").buffer, mimeType: "audio/wav" });

function createHarness() {
  const scheduled = [];
  const cancelled = new Set();
  const calls = {
    sessionActive: [],
    wakeDetected: 0,
    wakeDisabled: 0,
    ackDue: 0,
    expired: 0,
    recognized: [],
    uploaded: [],
    statuses: [],
    errors: [],
    interrupts: 0,
  };
  const scheduler = {
    setInterval(callback, delayMs) {
      const handle = { callback, delayMs, kind: "interval" };
      scheduled.push(handle);
      return handle;
    },
    clearInterval(handle) { cancelled.add(handle); },
    setTimeout(callback, delayMs) {
      const handle = { callback, delayMs, kind: "timeout" };
      scheduled.push(handle);
      return handle;
    },
    clearTimeout(handle) { cancelled.add(handle); },
  };
  const wakeWord = {
    async flush() {},
    lastDetectionEndSample: 0,
  };
  const listening = {
    currentState: "listening",
    setConversationSessionActive(active) { calls.sessionActive.push(active); },
  };
  const speech = {
    async recognize(audio, durationMs) {
      calls.recognized.push({ audio, durationMs });
      return { text: "你好", provider: "test" };
    },
  };
  const audioProcessor = {
    trimmed: [],
    async trimLeadingWakePhrase(audio, offsetMs, minRemainingMs) {
      this.trimmed.push({ audio, offsetMs, minRemainingMs });
      return audio;
    },
  };
  const callbacks = {
    isBusy: () => false,
    isConnected: () => true,
    isSpeaking: () => false,
    interruptPlayback: () => { calls.interrupts += 1; },
    sendRecognizedText: async (text) => { calls.uploaded.push(text); },
    onWakeDetected: () => { calls.wakeDetected += 1; },
    onWakeWordDisabled: () => { calls.wakeDisabled += 1; },
    onWakeAcknowledgementDue: () => { calls.ackDue += 1; },
    onContinuousStatus: (message) => calls.statuses.push(message),
    onSessionExpired: () => { calls.expired += 1; },
    onError: (error) => calls.errors.push(error),
  };
  const coordinator = new WakeWordSessionCoordinator(wakeWord, listening, speech, callbacks, audioProcessor, scheduler);
  return { coordinator, calls, scheduled, cancelled, listening, callbacks, wakeWord, speech, audioProcessor };
}

test("assistant activity extends an existing session but never creates one", () => {
  const { coordinator } = createHarness();
  coordinator.markAssistantActivity();
  assert.equal(coordinator.hasSession, false);
  coordinator.handleWake();
  assert.equal(coordinator.hasSession, true);
  coordinator.dispose();
  assert.equal(coordinator.hasSession, false);
});

test("wake opens a session and enables session-aware endpointing", () => {
  const { coordinator, calls } = createHarness();
  coordinator.handleWake();
  assert.equal(coordinator.hasSession, true);
  assert.deepEqual(calls.sessionActive, [true]);
  assert.equal(calls.wakeDetected, 1);
  coordinator.dispose();
});

test("unwoken speech stays local and never reaches ASR", async () => {
  const { coordinator, calls } = createHarness();
  await coordinator.handleSpeechSegment(createAudioPayload(), 800, Date.now(), true, 0);
  assert.equal(calls.recognized.length, 0);
  assert.equal(calls.uploaded.length, 0);
  assert.equal(coordinator.pendingSpeechSegments, 0);
  coordinator.dispose();
});

test("authorized speech is recognized and handed off in order", async () => {
  const { coordinator, calls } = createHarness();
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    coordinator.handleWake();
    now = 1001;
    await coordinator.handleSpeechSegment(createAudioPayload(), 800, now, true, 0);
    assert.equal(calls.recognized.length, 1);
    assert.deepEqual(calls.uploaded, ["你好"]);
    assert.equal(coordinator.pendingSpeechSegments, 0);
  } finally {
    Date.now = originalNow;
    coordinator.dispose();
  }
});

test("disabled wake engine clears authorization and cancels session", () => {
  const { coordinator, calls } = createHarness();
  coordinator.handleWake();
  coordinator.handleWakeWordState("disabled");
  assert.equal(coordinator.hasSession, false);
  assert.deepEqual(calls.sessionActive, [true, false]);
  assert.equal(calls.wakeDisabled, 1);
  coordinator.dispose();
});

test("dispose clears timers and prevents a later wake from reopening the session", () => {
  const { coordinator, scheduled, cancelled } = createHarness();
  coordinator.start();
  assert.equal(scheduled.length, 1);
  coordinator.dispose();
  assert.equal(cancelled.has(scheduled[0]), true);
  coordinator.handleWake();
  assert.equal(coordinator.hasSession, false);
});


test("dispose while waiting for KWS flush prevents later ASR submission", async () => {
  const harness = createHarness();
  let resolveFlush;
  harness.wakeWord.flush = () => new Promise((resolve) => { resolveFlush = resolve; });
  harness.coordinator.handleWake();
  const pending = harness.coordinator.handleSpeechSegment(createAudioPayload(), 800, Date.now(), true, 0);

  harness.coordinator.dispose();
  resolveFlush();
  await pending;

  assert.equal(harness.calls.recognized.length, 0);
  assert.equal(harness.calls.uploaded.length, 0);
  assert.equal(harness.coordinator.pendingSpeechSegments, 0);
});

test("dispose while ASR is pending prevents a late transcript from reaching the backend", async () => {
  const harness = createHarness();
  let resolveRecognition;
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  harness.speech.recognize = async () => new Promise((resolve) => { resolveRecognition = resolve; });

  try {
    harness.coordinator.handleWake();
    now = 1001;
    const pending = harness.coordinator.handleSpeechSegment(createAudioPayload(), 800, now, true, 0);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(typeof resolveRecognition, "function");
    harness.coordinator.dispose();
    resolveRecognition({ text: "迟到的指令", provider: "test" });
    await pending;

    assert.deepEqual(harness.calls.uploaded, []);
  } finally {
    Date.now = originalNow;
  }
});


test("wake phrase trimming is delegated through the injected interaction port", async () => {
  const harness = createHarness();
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    harness.coordinator.handleWake();
    harness.wakeWord.lastDetectionEndSample = 8000;
    now = 1001;
    await harness.coordinator.handleSpeechSegment(createAudioPayload(), 1200, 999, true, 0);
    assert.equal(harness.audioProcessor.trimmed.length, 1);
    assert.equal(harness.audioProcessor.trimmed[0].offsetMs, 620);
    assert.equal(harness.audioProcessor.trimmed[0].minRemainingMs, 300);
    assert.deepEqual(harness.calls.uploaded, ["你好"]);
  } finally {
    Date.now = originalNow;
    harness.coordinator.dispose();
  }
});


test("processSpeechSegment returns a recognition result without delivering a partial segment", async () => {
  const harness = createHarness();
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    harness.coordinator.handleWake();
    now = 1001;
    const result = await harness.coordinator.processSpeechSegment(
      createAudioPayload(),
      800,
      now,
      true,
      0,
    );

    assert.deepEqual(result, {
      status: "recognized",
      text: "你好",
      provider: "test",
    });
    assert.deepEqual(harness.calls.uploaded, []);
    assert.equal(harness.coordinator.pendingSpeechSegments, 0);
  } finally {
    Date.now = originalNow;
    harness.coordinator.dispose();
  }
});

test("legacy handleSpeechSegment wrapper still delivers a standalone recognized segment", async () => {
  const harness = createHarness();
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    harness.coordinator.handleWake();
    now = 1001;
    await harness.coordinator.handleSpeechSegment(
      createAudioPayload(),
      800,
      now,
      true,
      0,
    );
    assert.deepEqual(harness.calls.uploaded, ["你好"]);
  } finally {
    Date.now = originalNow;
    harness.coordinator.dispose();
  }
});
