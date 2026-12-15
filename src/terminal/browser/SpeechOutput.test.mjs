import test from "node:test";
import assert from "node:assert/strict";
import { SpeechOutput } from "./SpeechOutput.ts";

class FakeAudioContext {
  state = "running";
  currentTime = 1;
  destination = {};
  sources = [];
  gains = [];
  async resume() {}
  async close() { this.state = "closed"; }
  async decodeAudioData() { return {}; }
  createGain() {
    const events = [];
    const node = {
      events,
      disconnected: false,
      gain: {
        value: 1,
        cancelScheduledValues(time) { events.push({ type: "cancel", time }); },
        setValueAtTime(value, time) {
          this.value = value;
          events.push({ type: "set", value, time });
        },
        linearRampToValueAtTime(value, time) {
          this.value = value;
          events.push({ type: "ramp", value, time });
        },
      },
      connect() {},
      disconnect() { this.disconnected = true; },
    };
    this.gains.push(node);
    return node;
  }
  createBufferSource() {
    const source = {
      buffer: null,
      onended: null,
      connect() {},
      disconnect() {},
      start() {},
      stop() { this.onended?.(); },
    };
    this.sources.push(source);
    return source;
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

test("interrupt during AudioContext resume prevents stale speech from starting", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let releaseResume;
  let resumeCalls = 0;
  let createdSources = 0;
  let playbackStarted = false;

  class DelayedResumeAudioContext extends FakeAudioContext {
    static instance;

    constructor() {
      super();
      DelayedResumeAudioContext.instance = this;
    }

    async resume() {
      resumeCalls += 1;
      if (resumeCalls === 2) {
        await new Promise((resolve) => {
          releaseResume = resolve;
        });
        this.state = "running";
      }
    }

    createBufferSource() {
      createdSources += 1;
      return super.createBufferSource();
    }
  }

  globalThis.AudioContext = DelayedResumeAudioContext;

  try {
    const provider = {
      id: "test",
      name: "test",
      async synthesize() {
        return new ArrayBuffer(8);
      },
    };
    const callbacks = {
      onStatus() {},
      onSpeaking() {},
      onEnabled() {},
      onPlayback(active) {
        if (active) playbackStarted = true;
      },
    };

    const output = new SpeechOutput(provider, callbacks);
    await output.enable();
    DelayedResumeAudioContext.instance.state = "suspended";
    output.speak("等待恢复期间被打断");

    // 等待合成完成并进入第二次 resume()。
    for (let i = 0; i < 10 && !releaseResume; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(typeof releaseResume, "function");
    assert.equal(resumeCalls, 2);

    output.interrupt();
    releaseResume();

    // 等待被挂起的队列处理完成。
    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(createdSources, 0);
    assert.equal(playbackStarted, false);
    assert.equal(output.isPlaybackActive, false);

    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});

test("disable while AudioContext resume is pending does not re-enable speech", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let releaseResume;
  const enabledStates = [];

  class DelayedEnableAudioContext extends FakeAudioContext {
    async resume() {
      await new Promise((resolve) => {
        releaseResume = resolve;
      });
      this.state = "running";
    }
  }

  globalThis.AudioContext = DelayedEnableAudioContext;

  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(0); } },
      {
        onStatus() {},
        onSpeaking() {},
        onEnabled(enabled) { enabledStates.push(enabled); },
      },
    );

    const enabling = output.enable();
    for (let i = 0; i < 10 && !releaseResume; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(typeof releaseResume, "function");

    output.disable();
    releaseResume();
    await enabling;

    assert.deepEqual(enabledStates, [false]);
    assert.equal(output.isSpeaking, false);
    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});

test("dispose while AudioContext resume is pending cannot resurrect the output", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let releaseResume;
  const enabledStates = [];

  class DelayedEnableAudioContext extends FakeAudioContext {
    async resume() {
      await new Promise((resolve) => {
        releaseResume = resolve;
      });
      this.state = "running";
    }
  }

  globalThis.AudioContext = DelayedEnableAudioContext;

  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(0); } },
      {
        onStatus() {},
        onSpeaking() {},
        onEnabled(enabled) { enabledStates.push(enabled); },
      },
    );

    const enabling = output.enable();
    for (let i = 0; i < 10 && !releaseResume; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(typeof releaseResume, "function");

    const disposing = output.dispose();
    releaseResume();
    await Promise.all([enabling, disposing]);

    assert.deepEqual(enabledStates, [false]);
    assert.equal(output.isSpeaking, false);
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});

test("interrupt during audio decoding prevents the decoded stale buffer from playing", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let releaseDecode;
  let createdSources = 0;
  let playbackStarted = false;

  class DelayedDecodeAudioContext extends FakeAudioContext {
    async decodeAudioData() {
      await new Promise((resolve) => {
        releaseDecode = resolve;
      });
      return {};
    }

    createBufferSource() {
      createdSources += 1;
      return super.createBufferSource();
    }
  }

  globalThis.AudioContext = DelayedDecodeAudioContext;

  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      {
        onStatus() {},
        onSpeaking() {},
        onEnabled() {},
        onPlayback(active) {
          if (active) playbackStarted = true;
        },
      },
    );

    await output.enable();
    output.speak("解码期间被打断");

    for (let i = 0; i < 10 && !releaseDecode; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(typeof releaseDecode, "function");

    output.interrupt();
    releaseDecode();

    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(createdSources, 0);
    assert.equal(playbackStarted, false);
    assert.equal(output.isPlaybackActive, false);

    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});


test("interrupt releases playback queue immediately and ignores a late ended event from the old source", async () => {
  const originalAudioContext = globalThis.AudioContext;

  class ControlledPlaybackAudioContext extends FakeAudioContext {
    sources = [];

    createBufferSource() {
      const source = {
        buffer: null,
        onended: null,
        stopped: false,
        connect() {},
        start() {},
        stop() { this.stopped = true; },
      };
      this.sources.push(source);
      return source;
    }
  }

  globalThis.AudioContext = ControlledPlaybackAudioContext;

  try {
    const contextReady = [];
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      {
        onStatus() {},
        onSpeaking() {},
        onEnabled() {},
        onPlayback(active) { contextReady.push(active); },
      },
    );

    await output.enable();
    const context = output["audioContext"];
    output.speak("第一段正在播报");

    for (let i = 0; i < 10 && context.sources.length < 1; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(context.sources.length, 1);
    assert.equal(output.isPlaybackActive, true);

    const oldSource = context.sources[0];
    output.interrupt();
    assert.equal(oldSource.stopped, true);
    assert.equal(output.isPlaybackActive, false);

    output.speak("打断后立即接续的新播报");
    for (let i = 0; i < 10 && context.sources.length < 2; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(context.sources.length, 2);
    assert.equal(output.isPlaybackActive, true);

    // 模拟浏览器迟到派发旧 source 的 ended 事件。
    oldSource.onended?.();
    assert.equal(output.isPlaybackActive, true);

    context.sources[1].onended?.();
    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(output.isPlaybackActive, false);
    assert.equal(output.isSpeaking, false);
    assert.deepEqual(contextReady, [true, false, true, false]);

    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});


test("a playback start failure does not block the next queued speech", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let startCalls = 0;
  const statuses = [];

  class StartFailureAudioContext extends FakeAudioContext {
    sources = [];

    createBufferSource() {
      const source = {
        buffer: null,
        onended: null,
        connect() {},
        start() {
          startCalls += 1;
          if (startCalls === 1) throw new Error("simulated start failure");
        },
        stop() {},
      };
      this.sources.push(source);
      return source;
    }
  }

  globalThis.AudioContext = StartFailureAudioContext;

  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      {
        onStatus(status) { statuses.push(status); },
        onSpeaking() {},
        onEnabled() {},
      },
    );

    const originalError = console.error;
    console.error = () => {};
    try {
      await output.enable();
      const context = output["audioContext"];
      output.speak("第一段启动失败");
      output.speak("第二段应继续");

      for (let i = 0; i < 10 && startCalls < 2; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      assert.equal(startCalls, 2);
      assert.equal(context.sources.length, 2);
      assert.equal(output.isPlaybackActive, true);
      assert.ok(statuses.includes("语音合成或播放失败，请检查当前 TTS 服务"));

      context.sources[1].onended?.();
      for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      assert.equal(output.isPlaybackActive, false);
      assert.equal(output.isSpeaking, false);
      await output.dispose();
    } finally {
      console.error = originalError;
    }
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});


test("dispose during playback is idempotent and ignores late playback events", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let closeCalls = 0;
  let releaseClose;
  let createdContexts = 0;

  class DelayedCloseAudioContext extends FakeAudioContext {
    sources = [];

    constructor() {
      super();
      createdContexts += 1;
    }

    createBufferSource() {
      const source = {
        buffer: null,
        onended: null,
        connect() {},
        start() {},
        stop() {},
      };
      this.sources.push(source);
      return source;
    }

    async close() {
      closeCalls += 1;
      await new Promise((resolve) => {
        releaseClose = resolve;
      });
      this.state = "closed";
    }
  }

  globalThis.AudioContext = DelayedCloseAudioContext;

  try {
    const playbackStates = [];
    const enabledStates = [];
    const speakingStates = [];
    const statuses = [];
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      {
        onStatus(value) { statuses.push(value); },
        onSpeaking(value) { speakingStates.push(value); },
        onEnabled(value) { enabledStates.push(value); },
        onPlayback(value) { playbackStates.push(value); },
      },
    );

    await output.enable();
    const context = output["audioContext"];
    output.speak("正在播放时销毁");

    for (let i = 0; i < 10 && context.sources.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(context.sources.length, 1);
    assert.equal(output.isPlaybackActive, true);

    const oldSource = context.sources[0];
    const firstDispose = output.dispose();
    const secondDispose = output.dispose();
    assert.equal(firstDispose, secondDispose);
    assert.equal(closeCalls, 1);
    assert.equal(output.isPlaybackActive, false);

    // 模拟关闭 AudioContext 期间，浏览器才派发旧 source 的 ended。
    oldSource.onended?.();
    assert.equal(output.isPlaybackActive, false);

    releaseClose();
    await Promise.all([firstDispose, secondDispose]);

    output.speak("销毁后不能重新播放");
    await output.enable();
    assert.equal(createdContexts, 1);
    assert.equal(output.isSpeaking, false);
    assert.equal(output.isPlaybackActive, false);
    assert.deepEqual(enabledStates, [true, false]);

    assert.equal(closeCalls, 1);
    assert.deepEqual(playbackStates, [true, false]);
    // disable() 发布一次最终状态；队列的迟到 finally 不应重复回调。
    assert.deepEqual(speakingStates, [false, true, false]);
    assert.equal(statuses.at(-1), "语音已关闭");
  } finally {
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});


test("a TTS synthesis failure does not block the next queued speech", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let synthesisCalls = 0;
  class ControlledAudioContext extends FakeAudioContext {
    sources = [];
    createBufferSource() {
      const source = {
        buffer: null,
        onended: null,
        connect() {},
        start() {},
        stop() {},
      };
      this.sources.push(source);
      return source;
    }
  }
  globalThis.AudioContext = ControlledAudioContext;
  const originalError = console.error;
  console.error = () => {};
  try {
    const output = new SpeechOutput(
      {
        id: "test",
        name: "test",
        async synthesize() {
          synthesisCalls += 1;
          if (synthesisCalls === 1) throw new Error("synthetic failure");
          return new ArrayBuffer(8);
        },
      },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    await output.enable();
    const context = output["audioContext"];
    output.speak("第一段合成失败");
    output.speak("第二段继续播放");
    for (let i = 0; i < 10 && context.sources.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(synthesisCalls, 2);
    assert.equal(context.sources.length, 1);
    context.sources[0].onended?.();
    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(output.isSpeaking, false);
    await output.dispose();
  } finally {
    console.error = originalError;
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});

test("an audio decoding failure does not block the next queued speech", async () => {
  const originalAudioContext = globalThis.AudioContext;
  let decodeCalls = 0;
  class ControlledDecodeAudioContext extends FakeAudioContext {
    sources = [];
    async decodeAudioData() {
      decodeCalls += 1;
      if (decodeCalls === 1) throw new Error("decode failure");
      return {};
    }
    createBufferSource() {
      const source = {
        buffer: null,
        onended: null,
        connect() {},
        start() {},
        stop() {},
      };
      this.sources.push(source);
      return source;
    }
  }
  globalThis.AudioContext = ControlledDecodeAudioContext;
  const originalError = console.error;
  console.error = () => {};
  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    await output.enable();
    const context = output["audioContext"];
    output.speak("第一段解码失败");
    output.speak("第二段继续播放");
    for (let i = 0; i < 10 && context.sources.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(decodeCalls, 2);
    assert.equal(context.sources.length, 1);
    context.sources[0].onended?.();
    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(output.isSpeaking, false);
    await output.dispose();
  } finally {
    console.error = originalError;
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});


test("TTS snapshot keeps enabled, synthesis activity, and actual playback independent", async () => {
  const originalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;
  let resolveSynthesis;
  const events = [];
  try {
    const output = new SpeechOutput(
      {
        id: "test",
        name: "test",
        synthesize() {
          return new Promise((resolve) => { resolveSynthesis = resolve; });
        },
      },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    output.subscribeEvents((event) => events.push(event));

    assert.deepEqual(output.getSnapshot(), {
      state: { enabled: false, speaking: false, playbackActive: false },
      fault: null,
    });

    await output.enable();
    output.speak("测试合成与播放状态分离");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(output.getSnapshot().state, {
      enabled: true,
      speaking: true,
      playbackActive: false,
    });

    resolveSynthesis(new ArrayBuffer(8));
    for (let i = 0; i < 10 && !output.isPlaybackActive; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(output.getSnapshot().state, {
      enabled: true,
      speaking: true,
      playbackActive: true,
    });

    output.interrupt();
    assert.equal(output.getSnapshot().state.playbackActive, false);
    assert.ok(events.some((event) => event.type === "state-changed"
      && event.currentState.playbackActive === true));

    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(output.getSnapshot().state.speaking, false);
    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});

test("TTS exposes a structured recoverable fault and clears it after playback recovers", async () => {
  const originalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;
  const events = [];
  let calls = 0;
  try {
    const output = new SpeechOutput(
      {
        id: "test",
        name: "test",
        async synthesize() {
          calls += 1;
          if (calls === 1) throw new Error("temporary synthesis failure");
          return new ArrayBuffer(8);
        },
      },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    output.subscribeEvents((event) => events.push(event));
    const originalError = console.error;
    console.error = () => {};
    try {
      await output.enable();
      output.speak("第一次失败");
      for (let i = 0; i < 10 && !output.getSnapshot().fault; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.equal(output.getSnapshot().fault.code, "tts.playback-failed");
      assert.equal(output.getSnapshot().fault.recoverable, true);
      assert.ok(events.some((event) => event.type === "fault-raised"));

      output.speak("第二次恢复");
      for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.equal(output.getSnapshot().fault, null);
      assert.ok(events.some((event) => event.type === "fault-cleared"));
      await output.dispose();
    } finally {
      console.error = originalError;
    }
  } finally {
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});

test("disposing TTS releases generic event subscribers", async () => {
  const originalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;
  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(0); } },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    const events = [];
    output.subscribeEvents((event) => events.push(event));
    await output.enable();
    await output.dispose();
    const countAfterDispose = events.length;
    output.speak("销毁后忽略");
    assert.equal(events.length, countAfterDispose);
  } finally {
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});


test("duckPlayback and restorePlayback ramp the active source without stopping it", async () => {
  const originalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;
  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    await output.enable();
    output.speak("降低音量但继续播报");
    const context = output["audioContext"];
    for (let i = 0; i < 10 && context.sources.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(context.sources.length, 1);
    assert.equal(context.gains.length, 1);
    const source = context.sources[0];
    const gainNode = context.gains[0];

    assert.equal(output.duckPlayback(0.2, 80), true);
    assert.equal(gainNode.gain.value, 0.2);
    assert.ok(gainNode.events.some((event) => event.type === "ramp"
      && event.value === 0.2 && event.time === 1.08));
    assert.equal(output.isPlaybackActive, true);

    assert.equal(output.restorePlayback(120), true);
    assert.equal(gainNode.gain.value, 1);
    assert.ok(gainNode.events.some((event) => event.type === "ramp"
      && event.value === 1 && event.time === 1.12));
    assert.equal(output.isPlaybackActive, true);
    assert.equal(source.onended !== null, true);

    source.onended?.();
    for (let i = 0; i < 10 && output.isSpeaking; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(gainNode.disconnected, true);
    assert.equal(output.duckPlayback(), false);
    assert.equal(output.restorePlayback(), false);
    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});

test("ducked playback is safely disconnected on interrupt and a new source starts at normal volume", async () => {
  const originalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = FakeAudioContext;
  try {
    const output = new SpeechOutput(
      { id: "test", name: "test", async synthesize() { return new ArrayBuffer(8); } },
      { onStatus() {}, onSpeaking() {}, onEnabled() {} },
    );
    await output.enable();
    const context = output["audioContext"];

    output.speak("旧播报");
    for (let i = 0; i < 10 && context.sources.length < 1; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const oldSource = context.sources[0];
    const oldGain = context.gains[0];
    assert.equal(output.duckPlayback(0.15, 50), true);

    output.interrupt();
    assert.equal(oldGain.disconnected, true);
    assert.equal(output.restorePlayback(), false);

    output.speak("新播报");
    for (let i = 0; i < 10 && context.sources.length < 2; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(context.sources.length, 2);
    assert.equal(context.gains.length, 2);
    assert.equal(context.gains[1].gain.value, 1);
    assert.equal(output.isPlaybackActive, true);

    // A late ended event from the interrupted source cannot affect the new one.
    oldSource.onended?.();
    assert.equal(output.isPlaybackActive, true);
    assert.equal(output.duckPlayback(0.25, 0), true);
    assert.equal(context.gains[1].gain.value, 0.25);

    output.disable();
    assert.equal(context.gains[1].disconnected, true);
    assert.equal(output.isPlaybackActive, false);
    await output.dispose();
  } finally {
    if (originalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalAudioContext;
  }
});
