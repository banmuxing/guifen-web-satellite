import test from "node:test";
import assert from "node:assert/strict";
import { WakeWordCommandGate } from "./WakeWordCommandGate.ts";

test("唤醒词与命令连续说出时去掉唤醒词前缀且保持会话", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("桂芬儿，帮我查一下天气", 1500), "帮我查一下天气");
  assert.equal(gate.isActiveAt(1501), true);
});

test("只说唤醒词时不发送，并保持会话等待指令", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("桂芬儿。", 1500), null);
  assert.equal(gate.isActiveAt(2000), true);
  assert.equal(gate.resolveTranscript("打开客厅灯", 2500), "打开客厅灯");
});

test("连续多轮有效语音无需再次唤醒", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("打开客厅灯", 2000), "打开客厅灯");
  gate.markValidSpeech(12000);
  assert.equal(gate.resolveTranscript("再把灯调暗一点", 13000), "再把灯调暗一点");
  assert.equal(gate.isActiveAt(41999), true);
});

test("只有有效人声刷新 30 秒空闲计时", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  assert.equal(gate.isActiveAt(30999), true);
  assert.equal(gate.isActiveAt(31000), false);
});

test("有效人声在超时边界开始、分段稍后完成时仍可续期", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);

  // The app does not run timeout cleanup while a local speech segment is active.
  // Sherpa confirms the speech, and the segment callback arrives just after 30s.
  gate.markValidSpeech(31500);
  assert.equal(gate.isActiveAt(61499), true);
  assert.equal(gate.isActiveAt(61500), false);
});

test("背景噪声不调用有效人声刷新时，会话仍按原期限结束", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  // Noise is rejected locally, so markValidSpeech is intentionally not called.
  assert.equal(gate.isActiveAt(31000), false);
});

test("有效人声在空闲超时前出现时重新计时", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  gate.markValidSpeech(25000);
  assert.equal(gate.isActiveAt(54999), true);
  assert.equal(gate.isActiveAt(55000), false);
});

test("未唤醒时不会放行 ASR 文本", () => {
  const gate = new WakeWordCommandGate(30000);
  assert.equal(gate.resolveTranscript("帮我查天气", 1000), null);
});

test("同一语音段中检测到唤醒词时提供唤醒证据", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(6000);
  assert.equal(gate.wasWakeDetectedDuringUtterance(2000, 8000), true);
});

test("先唤醒后开始的新语音段不属于同段唤醒证据", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  assert.equal(gate.wasWakeDetectedDuringUtterance(2000, 3000), false);
});

test("重置会立即关闭连续对话会话", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);
  gate.reset();
  assert.equal(gate.hasSession, false);
  assert.equal(gate.isActiveAt(1001), false);
});

test("assistant response and long playback refresh the idle deadline", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markWake(1000);

  gate.markAssistantActivity(45000);
  assert.equal(gate.isActiveAt(74999), true);
  assert.equal(gate.isActiveAt(75000), false);

  gate.markAssistantActivity(90000);
  assert.equal(gate.isActiveAt(119999), true);
  assert.equal(gate.isActiveAt(120000), false);
});

test("assistant activity cannot create a session after reset", () => {
  const gate = new WakeWordCommandGate(30000);
  gate.markAssistantActivity(50000);
  assert.equal(gate.hasSession, false);
  assert.equal(gate.isActiveAt(50001), false);
});
