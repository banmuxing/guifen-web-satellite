import assert from "node:assert/strict";
import test from "node:test";
import { OpenAICompatibleTTSProvider } from "./OpenAICompatibleTTSProvider.ts";

test("sends an OpenAI-compatible speech request and returns audio bytes", async () => {
  let requestUrl = "";
  let requestInit;
  const provider = new OpenAICompatibleTTSProvider({
    id: "qwen-compatible", name: "兼容 TTS", endpoint: "https://voice.example.test/v1/audio/speech",
    model: "qwen-tts", voice: "speaker-1", speed: 1.1, responseFormat: "wav",
    fetcher: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    },
  });
  const result = await provider.synthesize("你好，桂芬儿。");
  assert.equal(requestUrl, "https://voice.example.test/v1/audio/speech");
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    input: "你好，桂芬儿。", response_format: "wav", speed: 1.1, model: "qwen-tts", voice: "speaker-1",
  });
  assert.equal(result.byteLength, 3);
});

test("does not accept JSON payloads as synthesized audio", async () => {
  const provider = new OpenAICompatibleTTSProvider({
    id: "test", name: "Test", endpoint: "/tts",
    fetcher: async () => new Response(JSON.stringify({ error: "unsupported" }), {
      status: 200, headers: { "content-type": "application/json" },
    }),
  });
  await assert.rejects(provider.synthesize("test"), /JSON 而不是音频/);
});
