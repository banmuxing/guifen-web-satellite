import test from "node:test";
import assert from "node:assert/strict";
import { GUIFEN_KEYWORD, WakeWordService, indexedDbWakeWordModelCache } from "./WakeWordService.ts";
import { StreamingPcmResampler } from "../../../services/audio/StreamingPcmResampler.ts";

test("桂芬儿关键词使用明确的模型词表 token", () => {
  assert.equal(GUIFEN_KEYWORD.label, "桂芬儿");
  assert.deepEqual(GUIFEN_KEYWORD.tokens, ["g", "uì", "f", "ēn", "ér"]);
});

test("16kHz 输入保持样本内容", () => {
  const resampler = new StreamingPcmResampler();
  const input = new Float32Array([0, 0.5, -0.5, 1]);
  assert.deepEqual([...resampler.process(input, 16000)], [...input]);
});

test("48kHz 连续帧被转换为 16kHz 且保留帧边界", () => {
  const resampler = new StreamingPcmResampler();
  const first = resampler.process(new Float32Array(480).fill(0.25), 48000);
  const second = resampler.process(new Float32Array(480).fill(0.25), 48000);
  assert.ok(first.length >= 159 && first.length <= 160);
  assert.ok(second.length >= 160 && second.length <= 161);
  for (const sample of [...first, ...second]) assert.ok(Math.abs(sample - 0.25) < 1e-6);
});

test("采样率变化时重置内部缓冲", () => {
  const resampler = new StreamingPcmResampler();
  resampler.process(new Float32Array(480).fill(0.2), 48000);
  assert.doesNotThrow(() => resampler.process(new Float32Array(320).fill(0.2), 32000));
});

test("任意分帧方式都保持 48kHz 到 16kHz 的采样连续性", () => {
  const input = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i / 17));
  const whole = new StreamingPcmResampler().process(input, 48000);
  const chunkedResampler = new StreamingPcmResampler();
  const first = chunkedResampler.process(input.slice(0, 2048), 48000);
  const second = chunkedResampler.process(input.slice(2048), 48000);
  assert.deepEqual([...first, ...second], [...whole]);
});

test("IndexedDB 不可用时安全退化为未缓存，不阻止模型加载", async () => {
  assert.equal(await indexedDbWakeWordModelCache.get("test-model"), null);
  await assert.doesNotReject(() => indexedDbWakeWordModelCache.set("test-model", {
    data: new ArrayBuffer(8),
    metadata: {},
  }));
});

test("an in-flight KWS result from before stop and restart cannot emit a stale wake", async () => {
  let resolveDetection;
  let signalProcessingStarted;
  const processingStarted = new Promise((resolve) => { signalProcessingStarted = resolve; });
  const pendingDetection = new Promise((resolve) => { resolveDetection = resolve; });
  const wakeEvents = [];
  let disposed = 0;
  const spotter = {
    async processAudio() {
      signalProcessingStarted();
      return pendingDetection;
    },
    async reset() {},
    dispose() { disposed += 1; },
  };
  const service = new WakeWordService({
    onWake: (...args) => wakeEvents.push(args),
  }, {
    cooldownMs: 0,
    modelCache: {
      async get() { return { data: new ArrayBuffer(8), metadata: {} }; },
      async set() {},
    },
    createSpotter: async () => spotter,
  });

  await service.start();
  service.feedAudio(new Float32Array(1600).fill(0.1), 16000);
  await processingStarted;
  service.stop();
  const restart = service.start();

  resolveDetection([{ label: "桂芬儿", startTime: 0, timestamps: [0.2] }]);
  await restart;
  await service.flush();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(wakeEvents.length, 0);
  assert.equal(service.currentState, "ready");
  await service.dispose();
  assert.equal(disposed, 1);
});

test("dispose invalidates a wake result while the KWS Worker is still processing", async () => {
  let resolveDetection;
  let signalProcessingStarted;
  const processingStarted = new Promise((resolve) => { signalProcessingStarted = resolve; });
  const pendingDetection = new Promise((resolve) => { resolveDetection = resolve; });
  const wakeEvents = [];
  let disposed = 0;
  const spotter = {
    async processAudio() {
      signalProcessingStarted();
      return pendingDetection;
    },
    async reset() {},
    dispose() { disposed += 1; },
  };
  const service = new WakeWordService({ onWake: () => wakeEvents.push(true) }, {
    cooldownMs: 0,
    modelCache: {
      async get() { return { data: new ArrayBuffer(8), metadata: {} }; },
      async set() {},
    },
    createSpotter: async () => spotter,
  });

  await service.start();
  service.feedAudio(new Float32Array(1600).fill(0.1), 16000);
  await processingStarted;
  const disposal = service.dispose();
  resolveDetection([{ label: "桂芬儿", startTime: 0, timestamps: [0.2] }]);
  await disposal;

  assert.deepEqual(wakeEvents, []);
  assert.equal(disposed, 1);
});
