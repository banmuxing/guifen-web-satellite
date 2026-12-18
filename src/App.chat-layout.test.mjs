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
  assert.match(appSource, /<section class="chat-panel">[\s\S]*?<div ref="chatScrollElement" class="chat-scroll">[\s\S]*?<section class="chat">/);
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

test("terminal and chat are separate top-level workspaces with navigation", () => {
  assert.match(appSource, /class="workspace-nav"/);
  assert.match(appSource, /v-if="currentView === 'terminal'" class="terminal-workspace"/);
  assert.match(appSource, /v-else class="chat-workspace"/);
  assert.match(appSource, /class="conversation-sidebar"/);
  assert.match(appSource, /class="chat-panel"/);
  assert.match(appSource, /@click="currentView = 'chat'"/);
  assert.match(appSource, /@click="currentView = 'terminal'"/);
});

test("Core chat workspace creates and switches real persisted conversations", () => {
  assert.match(appSource, /backendSession\.createConversation\("新聊天"\)/);
  assert.match(appSource, /backendSession\.selectConversation\(conversation\.id\)/);
  assert.match(appSource, /backendSession\.listConversations\(\)/);
  assert.match(appSource, /conversationSwitchBlocked/);
  assert.match(appSource, /还没有聊天/);
});
test("chat restores and follows the latest message without interrupting history reading", () => {
  assert.match(appSource, /function scrollChatToLatest\\(force = false\\)/);
  assert.match(appSource, /element\\.scrollTo\\(\\{/);
  assert.match(appSource, /distanceFromBottom > 120/);
  assert.match(appSource, /onHistory:[\\s\\S]*?scrollChatToLatest\\(true\\)/);
  assert.match(appSource, /addMessage\\("我", text\\);\\s*scrollChatToLatest\\(true\\)/);
  assert.match(appSource, /addMessage\\("我", recognizedText\\);\\s*scrollChatToLatest\\(true\\)/);
  assert.match(appSource, /view === "chat"[\\s\\S]*?scrollChatToLatest\\(true\\)/);
});
