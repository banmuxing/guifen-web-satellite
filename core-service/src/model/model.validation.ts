import type { ModelMessage, ModelRequest, ModelRole, ModelToolCall, ModelToolDefinition } from "./model.types.js";

const VALID_ROLES = new Set<ModelRole>(["system", "user", "assistant", "tool"]);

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
  const role = value.role as ModelRole;
  if (typeof value.content !== "string") {
    throw new ModelRequestValidationError(`messages[${index}].content must be text`);
  }
  if (role === "tool") {
    if (typeof value.toolCallId !== "string" || value.toolCallId.length < 1 || value.toolCallId.length > 128 ||
        value.toolCalls !== undefined || value.content.length === 0) {
      throw new ModelRequestValidationError(`messages[${index}] tool response is invalid`);
    }
    return { role, content: value.content, toolCallId: value.toolCallId };
  }
  if (value.toolCallId !== undefined) {
    throw new ModelRequestValidationError(`messages[${index}].toolCallId is only valid for tool messages`);
  }
  if (value.toolCalls !== undefined) {
    if (role !== "assistant" || !Array.isArray(value.toolCalls) || value.toolCalls.length < 1 || value.toolCalls.length > 16) {
      throw new ModelRequestValidationError(`messages[${index}].toolCalls is invalid`);
    }
    const ids = new Set<string>();
    const calls: ModelToolCall[] = value.toolCalls.map((call, callIndex) => {
      if (!isRecord(call) || typeof call.id !== "string" || call.id.length < 1 || call.id.length > 128 ||
          ids.has(call.id) || typeof call.name !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(call.name) ||
          typeof call.arguments !== "string" || call.arguments.length > 16_384) {
        throw new ModelRequestValidationError(`messages[${index}].toolCalls[${callIndex}] is invalid`);
      }
      ids.add(call.id);
      return { id: call.id, name: call.name, arguments: call.arguments };
    });
    return { role, content: value.content, toolCalls: calls };
  }
  if (value.content.trim().length === 0) {
    throw new ModelRequestValidationError(`messages[${index}].content must be non-empty text`);
  }
  return { role, content: value.content };
}

function validateTools(value: unknown): readonly ModelToolDefinition[] {
  if (!Array.isArray(value) || value.length > 32) {
    throw new ModelRequestValidationError("tools must be an array with at most 32 definitions");
  }
  const names = new Set<string>();
  let totalSchemaCharacters = 0;
  return value.map((item, index) => {
    if (!isRecord(item) || item.type !== "function" || !isRecord(item.function)) {
      throw new ModelRequestValidationError(`tools[${index}] is invalid`);
    }
    const fn = item.function;
    if (typeof fn.name !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(fn.name) ||
        names.has(fn.name) || typeof fn.description !== "string" || fn.description.length > 2000 ||
        !isRecord(fn.parameters)) {
      throw new ModelRequestValidationError(`tools[${index}].function is invalid`);
    }
    let schemaText: string | undefined;
    try {
      schemaText = JSON.stringify(fn.parameters);
    } catch {
      throw new ModelRequestValidationError(`tools[${index}].function.parameters must be JSON serializable`);
    }
    if (typeof schemaText !== "string" || schemaText.length > 16_384 || (totalSchemaCharacters += schemaText.length) > 65_536) {
      throw new ModelRequestValidationError("tool parameter schemas exceed the configured size limit");
    }
    names.add(fn.name);
    return {
      type: "function" as const,
      function: { name: fn.name, description: fn.description, parameters: fn.parameters }
    };
  });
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
  if (input.webSearch !== undefined && typeof input.webSearch !== "boolean") {
    throw new ModelRequestValidationError("webSearch must be boolean");
  }
  if (input.allowUnexposedToolCalls !== undefined && typeof input.allowUnexposedToolCalls !== "boolean") {
    throw new ModelRequestValidationError("allowUnexposedToolCalls must be boolean");
  }
  if (input.allowUnexposedToolCalls === true && (Array.isArray(input.tools) && input.tools.length > 0 || input.webSearch === true)) {
    throw new ModelRequestValidationError("allowUnexposedToolCalls requires a request without exposed tools");
  }
  if (input.signal !== undefined &&
      (typeof input.signal !== "object" || input.signal === null || typeof (input.signal as AbortSignal).aborted !== "boolean")) {
    throw new ModelRequestValidationError("signal must be an AbortSignal");
  }

  const messages = input.messages.map(validateMessage);
  const pendingToolCalls = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant" && message.toolCalls) {
      if (pendingToolCalls.size > 0) {
        throw new ModelRequestValidationError("assistant tool calls cannot be nested before previous calls are answered");
      }
      for (const call of message.toolCalls) pendingToolCalls.add(call.id);
    } else if (message.role === "tool") {
      if (!message.toolCallId || !pendingToolCalls.delete(message.toolCallId)) {
        throw new ModelRequestValidationError("tool result does not match a pending assistant tool call");
      }
    } else if (pendingToolCalls.size > 0) {
      throw new ModelRequestValidationError("all assistant tool calls must be answered before continuing");
    }
  }
  if (pendingToolCalls.size > 0) {
    throw new ModelRequestValidationError("assistant tool calls are missing tool results");
  }

  return {
    requestId: input.requestId,
    model: input.model,
    messages,
    maxOutputTokens: input.maxOutputTokens as number,
    reasoning: input.reasoning,
    stream: input.stream,
    timeoutMs: input.timeoutMs as number,
    ...(input.temperature === undefined ? {} : { temperature: input.temperature as number }),
    ...(input.signal === undefined ? {} : { signal: input.signal as AbortSignal }),
    ...(input.tools === undefined ? {} : { tools: validateTools(input.tools) }),
    ...(input.webSearch === undefined ? {} : { webSearch: input.webSearch }),
    ...(input.allowUnexposedToolCalls === true ? { allowUnexposedToolCalls: true } : {})
  };
}
