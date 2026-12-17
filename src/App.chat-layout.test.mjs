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

test("chat messages, delivery states and composer live in a dedicated panel", () => {
  assert.match(appSource, /<section class="chat-panel">[\s\S]*?<div class="chat-scroll">[\s\S]*?<section class="chat">/);
  assert.match(appSource, /class="chat-panel-header"/);
  assert.match(appSource, /class="input-area"/);
  assert.match(styleSource, /\.chat-panel\s*\{[\s\S]*?overflow:\s*hidden/);
  assert.match(styleSource, /\.chat-scroll\s*\{[\s\S]*?overflow-y:\s*auto/);
  assert.match(styleSource, /\.chat-panel \.input-area\s*\{[\s\S]*?flex-shrink:\s*0/);
});

test("the connection and device status section stays outside the chat panel", () => {
  const connectionIndex = appSource.indexOf('<section class="connection">');
  const chatPanelIndex = appSource.indexOf('<section class="chat-panel">');
  assert.ok(connectionIndex >= 0 && chatPanelIndex > connectionIndex);
  assert.ok(!appSource.slice(chatPanelIndex).includes('<section class="connection">'));
});
