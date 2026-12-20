import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const appSource = readFileSync(
  fileURLToPath(new URL("./App.vue", import.meta.url)),
  "utf8",
);
const styleSource = readFileSync(
  fileURLToPath(new URL("./style.css", import.meta.url)),
  "utf8",
);

test("the Satellite UI exposes an explicit fail-closed recovery-incomplete state", () => {
  assert.match(appSource, /v-else-if="deliverySnapshot\.recoveryIncomplete"/);
  assert.match(appSource, /待恢复请求未能完整装载，所有新指令已暂停/);
  assert.match(appSource, /系统没有部分恢复请求，也不会自动重发或丢弃请求/);
});

test("recovery-incomplete state prevents backend switching and voice dispatch", () => {
  assert.match(appSource, /snapshot\.recoveryIncomplete/);
  assert.match(appSource, /deliverySnapshot\.value\.recoveryIncomplete === true/);
  assert.match(appSource, /:disabled="deliverySnapshot\.recoveryIncomplete && !continuousListeningEnabled"/);
  assert.match(appSource, /:disabled="asrProcessing \|\| \(deliverySnapshot\.recoveryIncomplete && !microphoneRecording\)"/);
  assert.match(appSource, /if \(deliverySnapshot\.value\.recoveryIncomplete && !microphoneRecording\.value\)/);
  assert.match(appSource, /if \(deliverySnapshot\.value\.recoveryIncomplete && !continuousListeningEnabled\.value\)/);
  assert.match(appSource, /if \(deliverySnapshot\.value\.recoveryIncomplete\) \{/);
});

test("manual microphone clearly looks disabled during incomplete recovery", () => {
  assert.match(styleSource, /\.microphone-toggle:disabled\s*\{/);
  assert.match(styleSource, /\.microphone-toggle:disabled[\s\S]*?cursor:\s*not-allowed/);
  assert.match(appSource, /class="recovery-input-note"/);
  assert.match(appSource, /恢复期间已暂停手动录音/);
});


test("uncertain Core history is informational and never requires an abandon disposition to continue", () => {
  assert.match(appSource, /历史请求结果待核实/);
  assert.match(appSource, /无需放弃等待即可继续聊天/);
  assert.doesNotMatch(appSource, /放弃等待这条旧请求，继续交流/);
  assert.doesNotMatch(appSource, /放弃等待这条请求，继续后续消息/);
  assert.match(appSource, /新消息可继续独立提交/);
  assert.match(appSource, /跳过这条已确认未执行的消息，继续交流/);
  assert.match(appSource, /@click="skipFailedDelivery"/);
});

test("historical uncertainty never overwrites the live request/reply status", () => {
  const start = appSource.indexOf("unsubscribeDelivery = backendSession.subscribe");
  const end = appSource.indexOf("\n  backendSession.connect();", start);
  assert.ok(start >= 0 && end > start);
  const subscription = appSource.slice(start, end);
  assert.doesNotMatch(subscription, /if \(snapshot\.blockedByUncertainMessageId\)[\s\S]*?statusText\.value/);
  assert.match(subscription, /else if \(snapshot\.activeMessageId\)/);
});

test("an uncertain historical delivery remains visible but does not disable new chat messages or conversation switching", () => {
  const start = appSource.indexOf("const conversationSwitchBlocked = computed");
  const end = appSource.indexOf("const activeConversation =", start);
  assert.ok(start >= 0 && end > start);
  const guard = appSource.slice(start, end);
  assert.doesNotMatch(guard, /blockedByUncertainMessageId/);
  assert.match(appSource, /新消息可继续独立提交/);
  assert.match(appSource, /新消息可继续独立提交/);
});
