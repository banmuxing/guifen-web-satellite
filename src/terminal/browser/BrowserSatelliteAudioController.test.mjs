import assert from "node:assert/strict";
import test from "node:test";
import { BrowserSatelliteAudioController, createBrowserSatelliteAudioState } from "./BrowserSatelliteAudioController.ts";
import { BrowserPlaybackInterruptionCoordinator } from "./BrowserPlaybackInterruptionCoordinator.ts";

const createAudioPayload = (value = "valid audio payload") => ({ bytes: new TextEncoder().encode(value).buffer, mimeType: "audio/wav" });

function createFixture(options = {}) {
  const state = createBrowserSatelliteAudioState();
  const calls = {
    startRecording: 0,
    stopRecording: 0,
    wakeStart: 0,
    wakeStop: 0,
    wakeDispose: 0,
    listeningStart: 0,
    listeningStop: 0,
    listeningSuspend: 0,
    listeningResume: 0,
    playbackInterruptions: 0,
    playbackDucks: 0,
    playbackRestores: 0,
    playbackCandidateResolutions: 0,
    playbackCaptureResumesAfterWake: 0,
    listeningDispose: 0,
    terminalDispose: 0,
    sessionStart: 0,
    sessionDispose: 0,
    sessionWake: 0,
    wakeAcknowledgements: 0,
    recognized: [],
    aecArgs: null,
    playRecording: 0,
    stopPlayback: 0,
  };
  let terminalOptions;
  let recordingActive = false;
  let recognitionProcessing = false;
  let speechOutputBusy = false;
  let speechPlaybackActive = false;
  let recordingPlaybackActive = false;
  let sessionCallbacks;
  let wakeWordCallbacks;
  const audio = createAudioPayload();
  const terminal = {
    audioInput: {
      getDiagnostics: () => ({
        state: "live",
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
      }),
      async configureProcessing() {},
      async acquire() { throw new Error("not used by controller unit test"); },
      subscribe() { return () => {}; },
      async dispose() {},
    },
    speech: {
      get isSpeaking() { return speechOutputBusy; },
      get isPlaybackActive() { return speechPlaybackActive; },
      speak() {},
      toggle() {},
      interrupt() { calls.playbackInterruptions += 1; speechOutputBusy = false; speechPlaybackActive = false; terminalOptions?.speechCallbacks.onPlayback(false); },
      duckPlayback() { calls.playbackDucks += 1; return true; },
      restorePlayback() { calls.playbackRestores += 1; return true; },
      async enable() {},
      disable() {},
    },
    listening: {
      get isRecording() { return recordingActive; },
      get isPlaying() { return recordingPlaybackActive; },
      async startRecording() { calls.startRecording += 1; recordingActive = true; },
      async stopRecording() { calls.stopRecording += 1; recordingActive = false; terminalOptions?.listeningCallbacks.onRecording(false); return audio; },
      async playRecording() { calls.playRecording = (calls.playRecording || 0) + 1; recordingPlaybackActive = true; },
      stopPlayback() { calls.stopPlayback = (calls.stopPlayback || 0) + 1; recordingPlaybackActive = false; },
    },
    async dispose() { calls.terminalDispose += 1; },
  };
  const wakeWord = {
    currentState: "ready",
    lastDetectionEndSample: 0,
    async start() { calls.wakeStart += 1; },
    async flush() {},
    stop() { calls.wakeStop += 1; },
    feedAudio() {},
    async dispose() { calls.wakeDispose += 1; },
  };
  const continuous = {
    isActive: false,
    currentState: "stopped",
    async start() { calls.listeningStart += 1; this.isActive = true; this.currentState = "listening"; this.callbacks?.onStateChange("listening"); },
    async stop() { calls.listeningStop += 1; await options.stopListening?.(); this.isActive = false; this.currentState = "stopped"; this.callbacks?.onStateChange("stopped"); },
    async suspend() { calls.listeningSuspend += 1; this.currentState = "paused"; },
    async resume() { calls.listeningResume += 1; this.currentState = "listening"; },
    resolvePlaybackSpeechCandidate() { calls.playbackCandidateResolutions += 1; },
    isPlaybackDecisionPending: false,
    resumeCaptureAfterWake() { calls.playbackCaptureResumesAfterWake += 1; this.isPlaybackDecisionPending = false; },
    async dispose() { calls.listeningDispose += 1; this.isActive = false; },
    setConversationSessionActive() {},
    async reconfigureAudioProcessing() {},
  };
  const session = {
    start() { calls.sessionStart += 1; },
    markAssistantActivity() {},
    handleWakeWordState() {},
    handleWake() { calls.sessionWake += 1; if (speechOutputBusy) terminal.speech.interrupt(); },
    handleSpeechStarted() {},
    async handleSpeechSegment() {},
    async processSpeechSegment() {
      return options.processSpeechSegment
        ? options.processSpeechSegment()
        : { status: "recognized", text: "完整表达" };
    },
    cancelPendingWakeAcknowledgement() {},
    dispose() { calls.sessionDispose += 1; },
  };
  const controller = new BrowserSatelliteAudioController(state, {
    isBackendConnected: () => true,
    isMessageSending: () => false,
    async onRecognizedText(text) { calls.recognized.push(text); },
    onWakeAcknowledgementDue() { calls.wakeAcknowledgements += 1; },
  }, {
    createTerminal(terminalOptionsArg) {
      terminalOptions = terminalOptionsArg;
      options.onTerminalCreate?.(terminalOptionsArg);
      return terminal;
    },
    createSpeechInteraction() {
      return {
        get isProcessing() { return recognitionProcessing; },
        setState(value) { state.speechState = value; },
        async recognize() {
          return options.recognize
            ? options.recognize()
            : { text: "测试指令", provider: "fake-asr" };
        },
      };
    },
    createContinuousListening(callbacks) { continuous.callbacks = callbacks; return continuous; },
    createWakeWordProvider(callbacks) { wakeWordCallbacks = callbacks; return wakeWord; },
    createSpeechPresenceGate() {
      return {
        isSpeechActive: false,
        async load() {},
        processFrame() { return false; },
        consumeSegment() { return false; },
        reset() {},
        dispose() {},
      };
    },
    createSessionCoordinator(...args) { sessionCallbacks = args[3]; return session; },
    createWakePhraseAudioProcessor() { return { async trimLeadingWakePhrase(audio) { return audio; } }; },
    createAudioDiagnostics() {
      return {
        observeFrame() {},
        beginPlayback() {},
        endPlayback() {},
        refreshMicrophoneSettings() {},
        async toggleAec(speaking, playback) { calls.aecArgs = [speaking, playback]; },
      };
    },
    speechTurnPolicy: options.speechTurnPolicy,
    createPlaybackInterruption(...args) {
      return new BrowserPlaybackInterruptionCoordinator(...args);
    },
  });
  return { controller, state, calls, terminalOptions, terminal, continuous, wakeWord, wakeWordCallbacks, sessionCallbacks, setRecognitionProcessing(value) { recognitionProcessing = value; }, setSpeechOutputState(speaking, playback) { speechOutputBusy = speaking; speechPlaybackActive = playback; } };
}

test("manual recording is delegated to the terminal and recognized text is forwarded", async () => {
  const fixture = createFixture();
  await fixture.controller.toggleMicrophone();
  assert.equal(fixture.calls.startRecording, 1);

  fixture.terminalOptions.listeningCallbacks.onRecording(true);
  await fixture.controller.toggleMicrophone();

  assert.equal(fixture.calls.stopRecording, 1);
  assert.deepEqual(fixture.calls.recognized, ["测试指令"]);
  assert.equal(fixture.state.speechState, "idle");
});

test("manual recording stop does not overwrite an active ASR state", () => {
  const fixture = createFixture();
  fixture.state.speechState = "transcribing";
  fixture.setRecognitionProcessing(true);

  fixture.terminalOptions.listeningCallbacks.onRecording(false);

  assert.equal(fixture.state.speechState, "transcribing");

  fixture.setRecognitionProcessing(false);
  fixture.terminalOptions.listeningCallbacks.onRecording(false);
  assert.equal(fixture.state.speechState, "idle");
});

test("continuous listening starts and stops through injected providers", async () => {
  const fixture = createFixture();
  await fixture.controller.toggleContinuousListening();
  assert.equal(fixture.calls.wakeStart, 1);
  assert.equal(fixture.calls.listeningStart, 1);
  assert.equal(fixture.state.continuousListeningState, "listening");

  await fixture.controller.toggleContinuousListening();
  assert.equal(fixture.calls.listeningStop, 1);
  assert.equal(fixture.calls.wakeStop, 1);
  assert.equal(fixture.state.continuousListeningState, "stopped");
});

test("active manual recording blocks autonomous listening based on terminal ownership", async () => {
  const fixture = createFixture();
  await fixture.controller.toggleMicrophone();

  await fixture.controller.toggleContinuousListening();

  assert.equal(fixture.calls.wakeStart, 0);
  assert.equal(fixture.calls.listeningStart, 0);
  assert.equal(fixture.state.continuousListeningState, "stopped");
});

test("playback callbacks suspend and resume continuous listening", async () => {
  const fixture = createFixture();
  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  await Promise.resolve();
  assert.equal(fixture.calls.listeningSuspend, 1);

  fixture.terminalOptions.speechCallbacks.onPlayback(false);
  await Promise.resolve();
  assert.equal(fixture.calls.listeningResume, 1);
});

test("dispose is idempotent and releases every owned runtime component", async () => {
  const fixture = createFixture();
  fixture.controller.start();
  assert.equal(fixture.calls.sessionStart, 1);

  await fixture.controller.dispose();
  await fixture.controller.dispose();

  assert.equal(fixture.calls.sessionDispose, 1);
  assert.equal(fixture.calls.listeningDispose, 1);
  assert.equal(fixture.calls.wakeDispose, 1);
  assert.equal(fixture.calls.terminalDispose, 1);
  fixture.controller.start();
  assert.equal(fixture.calls.sessionStart, 1);
});

test("session busy checks use SpeechInteraction processing ownership, not the UI projection", () => {
  const fixture = createFixture();
  fixture.state.asrProcessing = false;
  fixture.setRecognitionProcessing(true);
  assert.equal(fixture.sessionCallbacks.isBusy(), true);

  fixture.setRecognitionProcessing(false);
  fixture.state.asrProcessing = true;
  assert.equal(fixture.sessionCallbacks.isBusy(), false);
});

test("wake session projection follows authorization lifecycle, not provider readiness", () => {
  const fixture = createFixture();
  assert.equal(fixture.state.wakeSessionActive, false);

  fixture.sessionCallbacks.onWakeDetected();
  assert.equal(fixture.state.wakeSessionActive, true);

  fixture.sessionCallbacks.onSessionExpired();
  assert.equal(fixture.state.wakeSessionActive, false);
});

test("session busy checks use the speech capability rather than the speaking UI projection", () => {
  const fixture = createFixture();
  fixture.state.speaking = false;
  fixture.setSpeechOutputState(true, false);
  assert.equal(fixture.sessionCallbacks.isBusy(), true);

  fixture.setSpeechOutputState(false, false);
  fixture.state.speaking = true;
  assert.equal(fixture.sessionCallbacks.isBusy(), false);
});

test("AEC decisions read actual speech and playback capability state", async () => {
  const fixture = createFixture();
  fixture.setSpeechOutputState(true, true);
  await fixture.controller.toggleAecDiagnostic();
  assert.deepEqual(fixture.calls.aecArgs, [true, true]);
});


test("manual recording stops an existing recording playback before acquiring the microphone", async () => {
  const fixture = createFixture();
  fixture.state.lastRecordingAudio = createAudioPayload("previous recording");
  await fixture.controller.toggleRecordingPlayback();
  assert.equal(fixture.calls.playRecording, 1);

  await fixture.controller.toggleMicrophone();

  assert.equal(fixture.calls.stopPlayback, 1);
  assert.equal(fixture.calls.startRecording, 1);
});

test("recording playback is refused while manual microphone recording is active", async () => {
  const fixture = createFixture();
  fixture.state.lastRecordingAudio = createAudioPayload("previous recording");
  await fixture.controller.toggleMicrophone();
  // Simulate a previously retained local recording becoming available while
  // the microphone state is active (the controller normally clears it on start).
  fixture.state.lastRecordingAudio = createAudioPayload("previous recording");

  await fixture.controller.toggleRecordingPlayback();

  assert.equal(fixture.calls.playRecording, 0);
  assert.match(fixture.state.microphoneStatus, /先停止手动录音/);
});

test("concurrent autonomous-listening toggles share one startup transition", async () => {
  const fixture = createFixture();
  let resolveWakeStart;
  fixture.wakeWord.start = () => {
    fixture.calls.wakeStart += 1;
    return new Promise((resolve) => { resolveWakeStart = resolve; });
  };

  const first = fixture.controller.toggleContinuousListening();
  const second = fixture.controller.toggleContinuousListening();
  await Promise.resolve();

  assert.equal(fixture.calls.wakeStart, 1);
  assert.equal(fixture.calls.listeningStart, 0);

  resolveWakeStart();
  await Promise.all([first, second]);

  assert.equal(fixture.calls.listeningStart, 1);
});

test("dispose waits for an in-flight wake startup and prevents microphone startup", async () => {
  const fixture = createFixture();
  let resolveWakeStart;
  fixture.wakeWord.start = () => new Promise((resolve) => { resolveWakeStart = resolve; });

  const startup = fixture.controller.toggleContinuousListening();
  await Promise.resolve();
  const disposal = fixture.controller.dispose();

  assert.equal(fixture.calls.listeningDispose, 0);
  resolveWakeStart();
  await Promise.all([startup, disposal]);

  assert.equal(fixture.calls.listeningStart, 0);
  assert.equal(fixture.calls.listeningDispose, 1);
  assert.equal(fixture.calls.wakeDispose, 1);
  assert.equal(fixture.calls.terminalDispose, 1);
});

test("microphone loss stops the wake provider and reports the input failure", () => {
  const fixture = createFixture();
  fixture.continuous.callbacks.onInputStateChange({
    state: "device-lost",
    reason: "track-ended",
    recoverable: true,
    message: "麦克风输入已中断",
  });

  assert.equal(fixture.calls.wakeStop, 1);
  assert.match(fixture.state.continuousListeningStatus, /麦克风输入已中断/);
});

test("disposing during autonomous-listening stop prevents stale UI updates", async () => {
  let resolveStop;
  const fixture = createFixture({
    stopListening: () => new Promise((resolve) => { resolveStop = resolve; }),
  });
  fixture.continuous.isActive = true;
  fixture.continuous.currentState = "listening";
  fixture.state.microphoneProcessingStatus = "保持原有诊断状态";

  const transition = fixture.controller.toggleContinuousListening();
  await Promise.resolve();
  const disposal = fixture.controller.dispose();
  resolveStop();
  await Promise.all([transition, disposal]);

  assert.equal(fixture.state.microphoneProcessingStatus, "保持原有诊断状态");
  assert.equal(fixture.calls.wakeStop, 0);
  assert.equal(fixture.calls.wakeDispose, 1);
});

test("concurrent dispose calls wait for the same resource teardown", async () => {
  const fixture = createFixture();
  let resolveTerminalDispose;
  fixture.terminal.dispose = () => {
    fixture.calls.terminalDispose += 1;
    return new Promise((resolve) => { resolveTerminalDispose = resolve; });
  };

  const first = fixture.controller.dispose();
  await new Promise((resolve) => setImmediate(resolve));
  let secondFinished = false;
  const second = fixture.controller.dispose().then(() => { secondFinished = true; });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fixture.calls.terminalDispose, 1);
  assert.equal(secondFinished, false);

  resolveTerminalDispose();
  await Promise.all([first, second]);
  assert.equal(secondFinished, true);
  assert.equal(fixture.calls.terminalDispose, 1);
});

test("wake-word callbacks are ignored after controller disposal", async () => {
  const fixture = createFixture();
  fixture.wakeWordCallbacks.onStateChange("ready");
  await fixture.controller.dispose();

  fixture.wakeWordCallbacks.onWake();
  fixture.wakeWordCallbacks.onStateChange("disabled");
  fixture.wakeWordCallbacks.onError(new Error("迟到的唤醒错误"));

  assert.equal(fixture.calls.sessionWake, 0);
  assert.equal(fixture.state.wakeWordState, "ready");
  assert.equal(fixture.state.continuousListeningStatus, "自主监听尚未开启");
});

test("session callbacks cannot mutate UI state or trigger actions after disposal", async () => {
  const fixture = createFixture();
  await fixture.controller.dispose();

  fixture.sessionCallbacks.onWakeDetected();
  fixture.sessionCallbacks.onWakeWordDisabled();
  fixture.sessionCallbacks.onContinuousStatus("销毁后的迟到状态");
  fixture.sessionCallbacks.onSessionExpired();
  fixture.sessionCallbacks.onWakeAcknowledgementDue();
  await fixture.sessionCallbacks.sendRecognizedText("销毁后的迟到指令");

  assert.equal(fixture.state.wakeSessionActive, false);
  assert.equal(fixture.state.continuousListeningStatus, "自主监听尚未开启");
  assert.equal(fixture.calls.wakeAcknowledgements, 0);
  assert.deepEqual(fixture.calls.recognized, []);
});

test("user actions cannot reacquire audio resources after controller disposal", async () => {
  const fixture = createFixture();
  fixture.state.lastRecordingAudio = createAudioPayload("previous recording");

  await fixture.controller.dispose();
  await fixture.controller.toggleMicrophone();
  await fixture.controller.toggleContinuousListening();
  await fixture.controller.toggleAecDiagnostic();
  await fixture.controller.toggleRecordingPlayback();
  fixture.controller.toggleVoice();
  fixture.controller.speak("销毁后的迟到调用");

  assert.equal(fixture.calls.startRecording, 0);
  assert.equal(fixture.calls.wakeStart, 0);
  assert.equal(fixture.calls.listeningStart, 0);
  assert.equal(fixture.calls.playRecording, 0);
  assert.equal(fixture.calls.aecArgs, null);
});


test("synchronous terminal callbacks during construction are safely deferred until dependencies exist", () => {
  const fixture = createFixture({
    onTerminalCreate(callbacks) {
      callbacks.speechCallbacks.onPlayback(true);
      callbacks.listeningCallbacks.onRecording(true);
    },
  });

  assert.equal(fixture.state.speechState, "recording");
  assert.equal(fixture.calls.listeningSuspend, 1);
  assert.equal(fixture.state.playbackActive, true);
});

test("manual ASR completing after controller disposal is not forwarded", async () => {
  let resolveRecognition;
  const fixture = createFixture({
    recognize: () => new Promise((resolve) => { resolveRecognition = resolve; }),
  });

  await fixture.controller.toggleMicrophone();
  fixture.terminalOptions.listeningCallbacks.onRecording(true);
  const stopping = fixture.controller.toggleMicrophone();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(typeof resolveRecognition, "function");
  await fixture.controller.dispose();
  resolveRecognition({ text: "销毁后返回的旧指令", provider: "fake-asr" });
  await stopping;

  assert.deepEqual(fixture.calls.recognized, []);
});


test("dispose waits for an in-flight microphone acquisition before releasing the terminal", async () => {
  const fixture = createFixture();
  let resolveStart;
  fixture.terminal.listening.startRecording = () => {
    fixture.calls.startRecording += 1;
    return new Promise((resolve) => {
      resolveStart = resolve;
    });
  };

  const starting = fixture.controller.toggleMicrophone();
  await Promise.resolve();
  const disposing = fixture.controller.dispose();
  await Promise.resolve();

  assert.equal(fixture.calls.terminalDispose, 0);
  resolveStart();
  await Promise.all([starting, disposing]);

  assert.equal(fixture.calls.terminalDispose, 1);
});

test("dispose waits for an in-flight AEC reconfiguration before releasing audio services", async () => {
  const fixture = createFixture();
  let resolveAec;
  fixture.controller["audioDiagnostics"].toggleAec = () => new Promise((resolve) => { resolveAec = resolve; });

  const changing = fixture.controller.toggleAecDiagnostic();
  await Promise.resolve();
  const disposing = fixture.controller.dispose();
  await Promise.resolve();

  assert.equal(fixture.calls.terminalDispose, 0);
  resolveAec();
  await Promise.all([changing, disposing]);

  assert.equal(fixture.calls.terminalDispose, 1);
});


function createSpeechTurnPolicy(settlingMs = 0) {
  return {
    settlingMs,
    recognitionTimeoutMs: 1000,
    maxPendingSegments: 4,
    scheduler: {
      now: () => performance.now(),
      schedule: (callback, delayMs) => setTimeout(callback, delayMs),
      cancel: (handle) => clearTimeout(handle),
    },
  };
}

const createSegmentMetadata = () => {
  const startedAtMonotonic = performance.now();
  return {
    segmentId: "controller-capture:0",
    captureSessionId: "controller-capture",
    sequence: 0,
    startedAtMonotonic,
    endedAtMonotonic: startedAtMonotonic + 5,
    capturedAtWallClock: Date.now(),
    speechPresenceConfirmed: true,
    durationMs: 5,
  };
};

test("configured speech-turn pipeline delivers only after a complete turn is finalized", async () => {
  const fixture = createFixture({ speechTurnPolicy: createSpeechTurnPolicy(0) });
  const callback = fixture.continuous.callbacks.onSegment;
  callback(createAudioPayload(), 5, Date.now(), true, 0, createSegmentMetadata());

  assert.deepEqual(fixture.calls.recognized, []);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, ["完整表达"]);
  assert.match(fixture.state.continuousListeningStatus, /完整语音表达已整理/);
  await fixture.controller.dispose();
});

test("configured speech-turn pipeline never delivers an incomplete turn", async () => {
  const fixture = createFixture({
    speechTurnPolicy: createSpeechTurnPolicy(0),
    processSpeechSegment: async () => ({
      status: "failed",
      error: { code: "asr.unavailable", message: "识别服务不可用" },
    }),
  });
  fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    5,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, []);
  assert.match(fixture.state.continuousListeningStatus, /不完整/);
  await fixture.controller.dispose();
});

test("without an approved speech-turn policy the compatibility path remains unchanged", async () => {
  const fixture = createFixture();
  await fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    5,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  assert.equal(fixture.calls.recognized.length, 0);
  assert.equal(typeof fixture.sessionCallbacks, "object");
  await fixture.controller.dispose();
});


test("playback filler is ignored after authorized ASR and the original TTS is restored", async () => {
  const fixture = createFixture({
    speechTurnPolicy: createSpeechTurnPolicy(0),
    processSpeechSegment: async () => ({ status: "recognized", text: "嗯" }),
  });

  fixture.setSpeechOutputState(true, true);
  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  fixture.continuous.callbacks.onPlaybackSpeechStart();
  assert.equal(fixture.calls.playbackDucks, 1);
  assert.equal(fixture.calls.playbackInterruptions, 0);

  fixture.continuous.callbacks.onPlaybackSpeechCaptureFinished(true);
  fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    500,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, []);
  assert.equal(fixture.calls.playbackInterruptions, 0);
  assert.equal(fixture.calls.playbackRestores, 1);
  assert.equal(fixture.calls.playbackCandidateResolutions, 1);
  assert.equal(fixture.state.playbackActive, true);
  await fixture.controller.dispose();
});

test("a short meaningful playback interruption stops TTS and enters the recognized-text delivery path", async () => {
  const fixture = createFixture({
    speechTurnPolicy: createSpeechTurnPolicy(0),
    processSpeechSegment: async () => ({ status: "recognized", text: "停" }),
  });

  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  fixture.continuous.callbacks.onPlaybackSpeechStart();
  fixture.continuous.callbacks.onPlaybackSpeechCaptureFinished(true);
  fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    500,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, ["停"]);
  assert.equal(fixture.calls.playbackInterruptions, 1);
  assert.equal(fixture.calls.playbackRestores, 0);
  assert.equal(fixture.state.playbackActive, false);
  assert.ok(fixture.calls.listeningResume >= 1);
  await fixture.controller.dispose();
});


test("a playback candidate releases the paused listener if TTS ends before ASR finishes", async () => {
  const fixture = createFixture({
    speechTurnPolicy: createSpeechTurnPolicy(0),
    processSpeechSegment: async () => ({ status: "recognized", text: "嗯" }),
  });

  fixture.setSpeechOutputState(true, true);
  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  fixture.continuous.callbacks.onPlaybackSpeechStart();
  fixture.continuous.callbacks.onPlaybackSpeechCaptureFinished(true);
  fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    500,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  // Simulate natural TTS completion before the recognition turn finalizes.
  fixture.setSpeechOutputState(false, false);
  fixture.terminalOptions.speechCallbacks.onPlayback(false);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, []);
  assert.equal(fixture.calls.playbackRestores, 1);
  assert.equal(fixture.calls.listeningResume, 1);
  assert.equal(fixture.continuous.currentState, "listening");
  await fixture.controller.dispose();
});

test("a local wake-word event keeps its immediate interruption path during a ducked candidate", () => {
  const fixture = createFixture();
  fixture.setSpeechOutputState(true, true);
  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  fixture.continuous.callbacks.onPlaybackSpeechStart();

  fixture.wakeWordCallbacks.onWake();

  assert.equal(fixture.calls.playbackInterruptions, 1);
  assert.equal(fixture.calls.sessionWake, 1);
  assert.equal(fixture.calls.listeningResume, 0);
  assert.equal(fixture.state.playbackActive, false);
});


test("a late ASR result from an earlier playback cannot interrupt a newer playback", async () => {
  let resolveRecognition;
  const fixture = createFixture({
    speechTurnPolicy: createSpeechTurnPolicy(0),
    processSpeechSegment: () => new Promise((resolve) => { resolveRecognition = resolve; }),
  });

  fixture.setSpeechOutputState(true, true);
  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  fixture.continuous.callbacks.onPlaybackSpeechStart();
  fixture.continuous.callbacks.onPlaybackSpeechCaptureFinished(true);
  fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    500,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  for (let i = 0; i < 10 && !resolveRecognition; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(typeof resolveRecognition, "function");

  // The old TTS ends and a different playback generation starts before ASR returns.
  fixture.setSpeechOutputState(false, false);
  fixture.terminalOptions.speechCallbacks.onPlayback(false);
  fixture.setSpeechOutputState(true, true);
  fixture.terminalOptions.speechCallbacks.onPlayback(true);

  resolveRecognition({ status: "recognized", text: "停" });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, ["停"]);
  assert.equal(fixture.calls.playbackInterruptions, 0);
  assert.equal(fixture.calls.playbackDucks, 2);
  assert.equal(fixture.state.playbackActive, true);
  await fixture.controller.dispose();
});


test("KWS retires an ASR-pending cough candidate without delivering its late transcript", async () => {
  let resolveRecognition;
  const fixture = createFixture({
    speechTurnPolicy: createSpeechTurnPolicy(0),
    processSpeechSegment: () => new Promise((resolve) => { resolveRecognition = resolve; }),
  });

  fixture.setSpeechOutputState(true, true);
  fixture.terminalOptions.speechCallbacks.onPlayback(true);
  fixture.continuous.callbacks.onPlaybackSpeechStart();
  fixture.continuous.callbacks.onPlaybackSpeechCaptureFinished(true);
  fixture.continuous.isPlaybackDecisionPending = true;
  fixture.continuous.callbacks.onSegment(
    createAudioPayload(),
    500,
    Date.now(),
    true,
    0,
    createSegmentMetadata(),
  );

  for (let i = 0; i < 10 && !resolveRecognition; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(typeof resolveRecognition, "function");

  fixture.wakeWordCallbacks.onWake();
  assert.equal(fixture.calls.playbackCaptureResumesAfterWake, 1);
  assert.equal(fixture.calls.playbackInterruptions, 1);
  assert.equal(fixture.calls.sessionWake, 1);

  resolveRecognition({ status: "recognized", text: "咳" });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(fixture.calls.recognized, []);
  await fixture.controller.dispose();
});
