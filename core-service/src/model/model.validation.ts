import type { ModelMessage, ModelRequest, ModelRole } from "./model.types.js";

const VALID_ROLES = new Set<ModelRole>(["system", "user", "assistant"]);

export class ModelRequestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelRequestValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateMessage(value: unknown, index: number): ModelMessage {
  if (!isRecord(value)) {
    throw new ModelRequestValidationError(`messages[${index}] must be an object`);
  }
  if (typeof value.role !== "string" || !VALID_ROLES.has(value.role as ModelRole)) {
    throw new ModelRequestValidationError(`messages[${index}].role is invalid`);
  }
  if (typeof value.content !== "string" || value.content.trim().length === 0) {
    throw new ModelRequestValidationError(`messages[${index}].content must be non-empty text`);
  }
  return { role: value.role as ModelRole, content: value.content };
}

export function validateModelRequest(input: unknown): ModelRequest {
  if (!isRecord(input)) {
    throw new ModelRequestValidationError("request must be an object");
  }
  if (typeof input.requestId !== "string" || input.requestId.trim().length === 0 || input.requestId.length > 128) {
    throw new ModelRequestValidationError("requestId must be a non-empty string of at most 128 characters");
  }
  if (typeof input.model !== "string" || input.model.trim().length === 0 || input.model.length > 128) {
    throw new ModelRequestValidationError("model must be a non-empty string of at most 128 characters");
  }
  if (!Array.isArray(input.messages) || input.messages.length === 0 || input.messages.length > 1000) {
    throw new ModelRequestValidationError("messages must contain between 1 and 1000 items");
  }
  if (!Number.isSafeInteger(input.maxOutputTokens) || (input.maxOutputTokens as number) < 1) {
    throw new ModelRequestValidationError("maxOutputTokens must be a positive safe integer");
  }
  if (input.reasoning !== "disabled" && input.reasoning !== "enabled") {
    throw new ModelRequestValidationError("reasoning must be disabled or enabled");
  }
  if (typeof input.stream !== "boolean") {
    throw new ModelRequestValidationError("stream must be boolean");
  }
  if (!Number.isSafeInteger(input.timeoutMs) || (input.timeoutMs as number) < 1 || (input.timeoutMs as number) > 600_000) {
    throw new ModelRequestValidationError("timeoutMs must be an integer between 1 and 600000");
  }
  if (input.temperature !== undefined &&
      (typeof input.temperature !== "number" || !Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2)) {
    throw new ModelRequestValidationError("temperature must be a finite number between 0 and 2");
  }
  if (input.signal !== undefined &&
      (typeof input.signal !== "object" || input.signal === null || typeof (input.signal as AbortSignal).aborted !== "boolean")) {
    throw new ModelRequestValidationError("signal must be an AbortSignal");
  }

  return {
    requestId: input.requestId,
    model: input.model,
    messages: input.messages.map(validateMessage),
    maxOutputTokens: input.maxOutputTokens as number,
    reasoning: input.reasoning,
    stream: input.stream,
    timeoutMs: input.timeoutMs as number,
    ...(input.temperature === undefined ? {} : { temperature: input.temperature as number }),
    ...(input.signal === undefined ? {} : { signal: input.signal as AbortSignal })
  };
}
