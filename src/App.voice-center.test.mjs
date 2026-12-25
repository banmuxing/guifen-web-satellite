import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("voice center is a separate workspace and keeps the audio privacy boundary", async () => {
  const source = await readFile(new URL("./App.vue", import.meta.url), "utf8");
  assert.match(source, /currentView === 'voice'/);
  assert.match(source, /SenseVoice Small/);
  assert.match(source, /浏览器录音先在本地转换为 WAV/);
  assert.match(source, /配置按当前浏览器终端单独保存/);
  assert.match(source, /voiceSettings\.tts\.responseFormat/);
  assert.match(source, /canApplyVoiceSettings/);
});
