import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadProcessor(frameSize = 256) {
  const source = await readFile(
    new URL("./vad-audio-processor.js", import.meta.url),
    "utf8",
  );
  const messages = [];
  let Processor;

  class AudioWorkletProcessorStub {
    constructor() {
      this.port = {
        postMessage(message) {
          messages.push(message);
        },
      };
    }
  }

  vm.runInNewContext(source, {
    AudioWorkletProcessor: AudioWorkletProcessorStub,
    registerProcessor(_name, implementation) {
      Processor = implementation;
    },
    Float32Array,
    Math,
  });

  return {
    processor: new Processor({ processorOptions: { frameSize } }),
    messages,
  };
}

test("AudioWorklet batches PCM into the configured frame size", async () => {
  const { processor, messages } = await loadProcessor(256);
  const output = [[new Float32Array(128)]];

  processor.process([[new Float32Array(128).fill(0.25)]], output);
  assert.equal(messages.length, 0);

  processor.process([[new Float32Array(128).fill(0.5)]], output);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, "audio-frame");
  assert.equal(messages[0].samples.length, 256);
  assert.ok(Math.abs(messages[0].samples[0] - 0.25) < 0.00001);
  assert.ok(Math.abs(messages[0].samples[200] - 0.5) < 0.00001);
});

test("AudioWorklet downmixes stereo input to mono", async () => {
  const { processor, messages } = await loadProcessor(128);
  const left = new Float32Array(128).fill(0.2);
  const right = new Float32Array(128).fill(0.4);

  processor.process([[left, right]], [[new Float32Array(128)]]);

  assert.equal(messages.length, 1);
  assert.ok(Math.abs(messages[0].samples[0] - 0.3) < 0.00001);
});

test("AudioWorklet keeps its output silent and tolerates missing input", async () => {
  const { processor, messages } = await loadProcessor(128);
  const outputChannel = new Float32Array(128).fill(1);

  assert.equal(processor.process([], [[outputChannel]]), true);
  assert.equal(messages.length, 0);
  assert.equal(outputChannel.every((sample) => sample === 0), true);
});
