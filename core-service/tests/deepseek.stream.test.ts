import assert from "node:assert/strict";
import test from "node:test";
import { DeepSeekAdapter, type FetchLike } from "../src/model/deepseek.adapter.js";
import type { ModelRequest, ModelStreamEvent } from "../src/model/model.types.js";

const request: ModelRequest = {
  requestId: "req-stream-1",
  model: "logical-default",
  messages: [{ role: "user", content: "你好" }],
  maxOutputTokens: 128,
  reasoning: "disabled",
  stream: true,
  timeoutMs: 1_000
};

function adapter(fetchImpl: FetchLike): DeepSeekAdapter {
  return new DeepSeekAdapter({ apiKey: "test-secret", modelId: "deepseek-flash" }, fetchImpl);
}

function streamResponse(chunks: Uint8Array[], status = 200): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index++]);
    }
  });
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } });
}

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

test("streams text deltas and final usage across arbitrary UTF-8 chunk boundaries", async () => {
  const source = [
    'data: {"id":"resp-1","model":"deepseek-flash","choices":[{"delta":{"content":"你"},"finish_reason":null}]}\r\n\r\n',
    'data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12,"prompt_cache_hit_tokens":3,"prompt_cache_miss_tokens":7}}\n\n',
    "data: [DONE]\n\n"
  ].join("");
  const encoded = bytes(source);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < encoded.length; i += 7) chunks.push(encoded.slice(i, i + 7));
  const client = adapter(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.deepEqual(body.thinking, { type: "disabled" });
    return streamResponse(chunks);
  });

  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  assert.deepEqual(events.filter(e => e.type === "text_delta").map(e => e.type === "text_delta" ? e.text : ""), ["你", "好"]);
  const completed = events.at(-1);
  assert.equal(completed?.type, "completed");
  if (completed?.type === "completed") {
    assert.equal(completed.providerResponseId, "resp-1");
    assert.equal(completed.usage.inputTokens, 10);
    assert.equal(completed.usage.cacheHitInputTokens, 3);
    assert.equal(completed.usage.cacheMissInputTokens, 7);
    assert.equal(completed.finishReason, "stop");
  }
});

test("emits a safe failure event for malformed SSE JSON", async () => {
  const client = adapter(async () => streamResponse([bytes("data: {bad json}\n\ndata: [DONE]\n\n")]));
  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  const last = events.at(-1);
  assert.equal(last?.type, "failed");
  if (last?.type === "failed") assert.equal(last.kind, "response_invalid");
});

test("emits a failure when the stream ends without [DONE]", async () => {
  const client = adapter(async () => streamResponse([bytes('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')]));
  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  assert.equal(events.at(-1)?.type, "failed");
});

test("maps HTTP failures into stream failure events", async () => {
  const client = adapter(async () => new Response(null, { status: 429 }));
  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  const last = events.at(-1);
  assert.equal(last?.type, "failed");
  if (last?.type === "failed") assert.equal(last.kind, "rate_limited");
});

test("emits a configuration failure without making a network request", async () => {
  let called = false;
  const client = new DeepSeekAdapter({ modelId: "deepseek-flash" }, async () => {
    called = true;
    return streamResponse([]);
  });
  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  assert.equal(called, false);
  assert.equal(events[0]?.type, "failed");
});

test("maps a streaming timeout to a failed event", async () => {
  const client = adapter(async (_input, init) => {
    const signal = init?.signal as AbortSignal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(new Error("aborted")), { once: true });
      }
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream({ ...request, timeoutMs: 10 })) events.push(event);
  const last = events.at(-1);
  assert.equal(last?.type, "failed");
  if (last?.type === "failed") assert.equal(last.kind, "timeout");
});

test("maps caller cancellation during streaming to a failed event", async () => {
  const controller = new AbortController();
  const client = adapter(async (_input, init) => {
    const signal = init?.signal as AbortSignal;
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        signal.addEventListener("abort", () => streamController.error(new Error("aborted")), { once: true });
      }
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  const events: ModelStreamEvent[] = [];
  const pending = (async () => {
    for await (const event of client.stream({ ...request, signal: controller.signal })) events.push(event);
  })();
  controller.abort();
  await pending;
  const last = events.at(-1);
  assert.equal(last?.type, "failed");
  if (last?.type === "failed") assert.equal(last.kind, "cancelled");
});

test("enforces the streaming response byte limit", async () => {
  const client = new DeepSeekAdapter({
    apiKey: "test-secret",
    modelId: "deepseek-flash",
    maxResponseBytes: 1024
  }, async () => streamResponse([bytes("data: " + "x".repeat(2048))]));
  const events: ModelStreamEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  const last = events.at(-1);
  assert.equal(last?.type, "failed");
  if (last?.type === "failed") assert.equal(last.kind, "response_invalid");
});
