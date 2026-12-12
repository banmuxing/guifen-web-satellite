import test from "node:test";
import assert from "node:assert/strict";
import { shouldRequestWakeAcknowledgement } from "./WakeAcknowledgement.ts";

test("requests a hub acknowledgement for a wake-only utterance", () => {
  assert.equal(shouldRequestWakeAcknowledgement(true, false), true);
});

test("does not request an acknowledgement when a command follows the wake word", () => {
  assert.equal(shouldRequestWakeAcknowledgement(true, true), false);
});

test("does not request an acknowledgement for ordinary speech in an active session", () => {
  assert.equal(shouldRequestWakeAcknowledgement(false, false), false);
});
