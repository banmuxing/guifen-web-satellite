import test from "node:test";
import assert from "node:assert/strict";
import { WakeWordCommandGate } from "./WakeWordCommandGate.ts";

test("唤醒词与命令连续说出时去掉唤醒词前缀", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("桂芬儿，帮我查一下天气", 1500), "帮我查一下天气");
  assert.equal(gate.isArmedAt(1501), false);
});

test("只说唤醒词时不发送，并继续等待后续命令", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("桂芬儿。", 1500), null);
  assert.equal(gate.isArmedAt(11499), true);
  assert.equal(gate.resolveTranscript("打开客厅灯", 2000), "打开客厅灯");
});

test("未唤醒时不会放行语音段", () => {
  const gate = new WakeWordCommandGate(10000);
  assert.equal(gate.resolveTranscript("帮我查天气", 1000), null);
});

test("指令等待窗口过期后关闭", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.isArmedAt(10999), true);
  assert.equal(gate.isArmedAt(11000), false);
  assert.equal(gate.resolveTranscript("打开灯", 11000), null);
});

test("重置会立即关闭指令窗口", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  gate.reset();
  assert.equal(gate.isArmedAt(1001), false);
});

test("没有标点时也能去掉连续说出的唤醒词前缀", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("桂芬儿帮我打开书房灯", 1200), "帮我打开书房灯");
});

test("超过 10 秒才结束的长指令仍可通过（讲话在唤醒窗口内开始）", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("帮我整理这份很长的任务", 12500, 5000), "帮我整理这份很长的任务");
});

test("指令在唤醒窗口过期后才开始时仍会被拦截", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.resolveTranscript("打开客厅灯", 13000, 11000), null);
});

test("唤醒词在同一段长语音中途被检测到时允许整段进入 ASR", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(6000);
  assert.equal(gate.resolveTranscript("桂芬儿帮我分析一下", 18000, 2000), "帮我分析一下");
});

test("同一语音段内检测到唤醒词时提供本地语音证据", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(6000);
  assert.equal(gate.wasWakeDetectedDuringUtterance(2000, 8000), true);
});

test("先唤醒后开始的新语音段不属于同段唤醒证据", () => {
  const gate = new WakeWordCommandGate(10000);
  gate.markWake(1000);
  assert.equal(gate.wasWakeDetectedDuringUtterance(2000, 3000), false);
});
