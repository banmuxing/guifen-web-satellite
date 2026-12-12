import test from "node:test";
import assert from "node:assert/strict";
import { checkArchitecture, collectSourceFiles } from "./check-architecture.mjs";

test("current source tree respects the enforced architecture boundaries", () => {
  const violations = checkArchitecture(collectSourceFiles());
  assert.deepEqual(violations, []);
});

test("core cannot import a browser terminal implementation", () => {
  const violations = checkArchitecture({
    "src/core/Example.ts": 'import { BrowserThing } from "../terminal/browser/BrowserThing";',
    "src/terminal/browser/BrowserThing.ts": "export class BrowserThing {}",
  });
  assert.ok(violations.some((item) => item.includes("core may depend only on core")));
});

test("interaction cannot add an unreviewed service dependency", () => {
  const violations = checkArchitecture({
    "src/interaction/NewFlow.ts": 'import { ConcreteService } from "../services/asr/NewConcreteService";',
    "src/services/asr/NewConcreteService.ts": "export class ConcreteService {}",
  });
  assert.ok(violations.some((item) => item.includes("interaction must depend on interaction/core ports")));
});

test("services cannot import terminal implementations", () => {
  const violations = checkArchitecture({
    "src/services/NewService.ts": 'import { BrowserThing } from "../terminal/browser/BrowserThing";',
    "src/terminal/browser/BrowserThing.ts": "export class BrowserThing {}",
  });
  assert.ok(violations.some((item) => item.includes("services must not depend")));
});

test("Nestor SDK cannot leak outside the Nestor adapter", () => {
  const violations = checkArchitecture({
    "src/interaction/BadFlow.ts": 'import { Satellite } from "@nestor-home/satellite";',
  });
  assert.ok(violations.some((item) => item.includes("Nestor SDK may be imported only")));
});

test("core cannot access browser runtime globals", () => {
  const violations = checkArchitecture({
    "src/core/BadCapability.ts": "export const current = navigator.mediaDevices;",
  });
  assert.ok(violations.some((item) => item.includes("core must not access browser runtime globals")));
});

test("interaction cannot import a concrete ASR manager", () => {
  const violations = checkArchitecture({
    "src/interaction/SpeechInteraction.ts": 'import type { ASRManager } from "../services/asr/ASRManager";',
    "src/services/asr/ASRManager.ts": "export interface ASRManager {}",
  });
  assert.ok(violations.some((item) => item.includes("interaction must depend on interaction/core ports")));
});

test("interaction can depend on an interaction-owned speech port", () => {
  const violations = checkArchitecture({
    "src/interaction/SpeechInteraction.ts": 'import type { ASRTranscriptionPort } from "./SpeechRecognitionPort";',
    "src/interaction/SpeechRecognitionPort.ts": "export interface ASRTranscriptionPort {}",
  });
  assert.deepEqual(violations, []);
});


test("services cannot own browser-only runtime APIs", () => {
  const violations = checkArchitecture({
    "src/services/audio/BadBrowserService.ts": "export class BadBrowserService { private context: AudioContext | null = null; }",
  });
  assert.ok(violations.some((item) => item.includes("browser runtime APIs must live in a terminal platform adapter")));
});


test("platform-neutral contracts cannot expose Blob, File, or FormData", () => {
  const violations = checkArchitecture({
    "src/core/BadAudioContract.ts": "export interface BadAudioContract { audio: Blob; }",
    "src/interaction/BadSpeechPort.ts": "export type BadSpeechPort = File;",
  });
  assert.equal(violations.length, 2);
  assert.ok(violations.every((item) => item.includes("platform-neutral contracts must use AudioPayload")));
});

test("service algorithms cannot expose browser binary types", () => {
  const violations = checkArchitecture({
    "src/services/vad/BadAudioCodec.ts": "export function encode(): Blob { return new Blob(); }",
  });
  assert.equal(violations.length, 1);
  assert.ok(violations[0].includes("service contracts and algorithms must use AudioPayload"));
});


test("the generic conversation controller does not own Nestor endpoint or room configuration", () => {
  const source = collectSourceFiles()["src/interaction/ConversationController.ts"];
  assert.doesNotMatch(source, /\bcore\s*:\s*string/);
  assert.doesNotMatch(source, /\broom\s*:\s*string/);
});

test("the generic backend callback contract does not expose Nestor-only diagnostics", () => {
  const source = collectSourceFiles()["src/core/BackendAdapter.ts"];
  assert.doesNotMatch(source, /\bonBehavior\b|\bonIdentify\b/);
});
