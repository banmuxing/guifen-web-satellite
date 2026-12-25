import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchQwenVoiceCatalog,
  normalizeTtsVoiceOptions,
  QWEN_TTS_VOICES_ENDPOINT,
} from "./QwenVoiceCatalog.ts";

test("normalizes a Qwen string voice list and removes duplicates", () => {
  assert.deepEqual(
    normalizeTtsVoiceOptions({ voices: ["vivian", "serena", "VIVIAN", "", 12] }),
    [{ id: "vivian", label: "vivian" }, { id: "serena", label: "serena" }],
  );
});

test("normalizes object voice entries while preserving readable labels", () => {
  assert.deepEqual(
    normalizeTtsVoiceOptions({ data: { voices: [
      { id: "vivian", name: "Vivian" },
      { speaker_id: "serena", display_name: "Serena" },
    ] } }),
    [{ id: "vivian", label: "Vivian" }, { id: "serena", label: "Serena" }],
  );
});

test("fetches the voice catalog with same-origin credentials and no cache", async () => {
  let requestedUrl = "";
  let requestedInit: RequestInit | undefined;
  const options = await fetchQwenVoiceCatalog(async (input, init) => {
    requestedUrl = String(input);
    requestedInit = init;
    return new Response(JSON.stringify({ voices: ["vivian", "serena"] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.equal(requestedUrl, QWEN_TTS_VOICES_ENDPOINT);
  assert.equal(requestedInit?.method, "GET");
  assert.equal(requestedInit?.credentials, "same-origin");
  assert.equal(requestedInit?.cache, "no-store");
  assert.deepEqual(options.map(option => option.id), ["vivian", "serena"]);
});

test("reports authorization and malformed catalog failures without inventing voices", async () => {
  await assert.rejects(
    fetchQwenVoiceCatalog(async () => new Response("unauthorized", { status: 401 })),
    /HTTP 401/,
  );
  await assert.rejects(
    fetchQwenVoiceCatalog(async () => new Response(JSON.stringify({ voices: [] }), { status: 200 })),
    /没有返回可用的音色列表/,
  );
});
