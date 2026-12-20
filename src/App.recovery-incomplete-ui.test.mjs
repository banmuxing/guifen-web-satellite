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


test("Core delivery blockers expose an explicit, audited continue action on the terminal view", () => {
  assert.match(appSource, /放弃等待这条旧请求，继续交流/);
  assert.match(appSource, /@click="abandonCoreUncertain"/);
  assert.match(appSource, /不会取消、重发或删除原请求/);
  assert.match(appSource, /跳过这条已确认未执行的消息，继续交流/);
  assert.match(appSource, /@click="skipFailedDelivery"/);
});

test("an uncertain historical delivery remains visible but does not disable new chat messages or conversation switching", () => {
  const start = appSource.indexOf("const conversationSwitchBlocked = computed");
  const end = appSource.indexOf("const activeConversation =", start);
  assert.ok(start >= 0 && end > start);
  const guard = appSource.slice(start, end);
  assert.doesNotMatch(guard, /blockedByUncertainMessageId/);
  assert.match(appSource, /新消息会使用独立 requestId 继续提交/);
  assert.match(appSource, /新消息仍可独立提交/);
});
