import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateCreateMemoryInput, validateMemoryEventType, validateMemorySourceInput } from "../src/memory/memory.validation.js";
import type { CreateMemoryInput, MemorySourceInput } from "../src/memory/memory.types.js";

const validSource: MemorySourceInput = {
  sourceKind: "user_remember_request",
  sourceType: "dialogue_message",
  sourceRef: "message-123",
  sourceCapturedAt: "2026-12-15T00:00:00.000Z",
  extractionMethod: "explicit-command",
};

const validInput: CreateMemoryInput = {
  principalId: "principal-a",
  memoryType: "preference",
  sensitivity: "ordinary",
  content: "用户偏好使用中文交流。",
  confirmationState: "explicit_remember_request",
  confidence: 1,
  importance: 80,
  changeReason: "用户明确要求记住",
  actorType: "user",
  sources: [validSource]
};

describe("Memory input validation", () => {
  it("accepts a valid explicit memory request with a traceable source", () => {
    assert.doesNotThrow(() => validateCreateMemoryInput(validInput));
  });

  it("rejects secret data regardless of save authorization", () => {
    assert.throws(
      () => validateCreateMemoryInput({
        ...validInput,
        sensitivity: "secret",
        sensitiveSaveAuthorized: true
      }),
      /MEMORY_SECRET_CANNOT_BE_STORED/
    );
  });

  it("requires explicit save authorization for sensitive data", () => {
    assert.throws(
      () => validateCreateMemoryInput({
        ...validInput,
        sensitivity: "sensitive"
      }),
      /MEMORY_SENSITIVE_SAVE_REQUIRES_EXPLICIT_AUTHORIZATION/
    );
    assert.doesNotThrow(
      () => validateCreateMemoryInput({
        ...validInput,
        sensitivity: "sensitive",
        sensitiveSaveAuthorized: true
      })
    );
  });

  it("rejects missing or invalid source capture time", () => {
    assert.throws(
      () => validateMemorySourceInput({
        ...validSource,
        sourceCapturedAt: ""
      }),
      /MEMORY_INVALID_SOURCE_TIME/
    );
    assert.throws(
      () => validateMemorySourceInput({
        ...validSource,
        sourceCapturedAt: "2026-12-15T08:00:00+08:00"
      }),
      /MEMORY_INVALID_SOURCE_TIME/
    );
  });

  it("rejects content exceeding the code-point limit and invalid valid-time ranges", () => {
    assert.throws(
      () => validateCreateMemoryInput({
        ...validInput,
        content: "记".repeat(8_001)
      }),
      /MEMORY_INVALID_CONTENT/
    );
    assert.throws(
      () => validateCreateMemoryInput({
        ...validInput,
        validFrom: "2026-12-16T00:00:00.000Z",
        validUntil: "2026-12-15T00:00:00.000Z"
      }),
      /MEMORY_INVALID_VALID_TIME_RANGE/
    );
  });

  it("rejects unknown event types", () => {
    assert.throws(() => validateMemoryEventType("unknown"), /MEMORY_INVALID_EVENT_TYPE/);
    assert.doesNotThrow(() => validateMemoryEventType("deleted"));
  });
});
