import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const appSource = readFileSync(
  fileURLToPath(new URL("./App.vue", import.meta.url)),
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
