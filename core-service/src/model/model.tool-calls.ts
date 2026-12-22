import type { ModelToolCall } from "./model.types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalize OpenAI-compatible function calls without trusting provider payloads.
 * Arguments remain JSON text so the tool boundary can validate them against its
 * own schema immediately before execution.
 */
export function normalizeModelToolCalls(value: unknown): readonly ModelToolCall[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 16) {
    throw new Error("MODEL_TOOL_CALLS_INVALID");
  }
  const ids = new Set<string>();
  return value.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" ||
        item.id.length < 1 || item.id.length > 128 || ids.has(item.id) ||
        item.type !== "function" || !isRecord(item.function) ||
        typeof item.function.name !== "string" ||
        !/^[a-z][a-z0-9_]{1,63}$/.test(item.function.name) ||
        typeof item.function.arguments !== "string" ||
        item.function.arguments.length > 16_384) {
      throw new Error(`MODEL_TOOL_CALL_INVALID_${index}`);
    }
    ids.add(item.id);
    return {
      id: item.id,
      name: item.function.name,
      arguments: item.function.arguments
    };
  });
}

const DSML_OPEN = /^<｜{1,2}DSML｜{1,2}\s*(calls|tool_calls|invoke|parameter)(?:\s+([^>]*))?>/;
const DSML_CLOSE = /^<\/｜{1,2}DSML｜{1,2}\s*(calls|tool_calls|invoke|parameter)>/;

function readDsmlOpen(source: string, expected: string): { length: number; attributes: string } {
  const match = DSML_OPEN.exec(source);
  if (!match || match[1] !== expected) throw new Error("MODEL_DSML_STRUCTURE_INVALID");
  return { length: match[0].length, attributes: match[2] ?? "" };
}

function readDsmlClose(source: string, expected: string): number {
  const match = DSML_CLOSE.exec(source);
  if (!match || match[1] !== expected) throw new Error("MODEL_DSML_STRUCTURE_INVALID");
  return match[0].length;
}

function skipWhitespace(source: string, offset: number): number {
  while (offset < source.length && /\s/.test(source[offset]!)) offset += 1;
  return offset;
}

function parseSingleAttribute(attributes: string, name: string): string {
  const match = new RegExp(`^${name}="([^"<>]{1,128})"$`).exec(attributes.trim());
  if (!match) throw new Error("MODEL_DSML_ATTRIBUTE_INVALID");
  return match[1]!;
}

/**
 * Parse DeepSeek DSML tool-call blocks from assistant content.
 *
 * Returns null for ordinary assistant text. A DSML-looking block is treated
 * strictly: malformed XML-like structure, unknown attributes, duplicate
 * parameters, invalid JSON parameters, or tools not exposed in this request
 * are rejected instead of being displayed as if they were executed.
 */
export function normalizeDeepSeekDsmlToolCalls(
  content: string,
  allowedToolNames: ReadonlySet<string>,
  requestId: string,
  allowUnexposedTools = false
): readonly ModelToolCall[] | null {
  const markerIndexes = [
    content.indexOf("<｜DSML｜"),
    content.indexOf("<｜｜DSML｜｜")
  ].filter(index => index >= 0);
  if (markerIndexes.length === 0) return null;

  // Providers may prepend a short natural-language lead-in before the DSML
  // block. Parse from the first protocol marker, never from the prose prefix.
  const source = content.slice(Math.min(...markerIndexes)).trim();
  let offset = 0;
  const calls: ModelToolCall[] = [];
  const rootName = DSML_OPEN.exec(source)?.[1];
  if (rootName !== "calls" && rootName !== "tool_calls") throw new Error("MODEL_DSML_STRUCTURE_INVALID");
  const root = readDsmlOpen(source, rootName);
  if (root.attributes !== "") throw new Error("MODEL_DSML_ATTRIBUTE_INVALID");
  offset += root.length;

  while (true) {
    offset = skipWhitespace(source, offset);
    const remaining = source.slice(offset);
    if (remaining.startsWith("</｜DSML｜") || remaining.startsWith("</｜｜DSML｜｜")) {
      offset += readDsmlClose(remaining, rootName);
      break;
    }
    if (calls.length >= 16) throw new Error("MODEL_DSML_TOO_MANY_CALLS");

    const invoke = readDsmlOpen(remaining, "invoke");
    const toolName = parseSingleAttribute(invoke.attributes, "name");
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(toolName) || (!allowedToolNames.has(toolName) && !allowUnexposedTools)) {
      throw new Error("MODEL_DSML_TOOL_NOT_EXPOSED");
    }
    offset += invoke.length;

    const parameters: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    while (true) {
      offset = skipWhitespace(source, offset);
      const parameterSource = source.slice(offset);
      if (parameterSource.startsWith("</｜DSML｜") || parameterSource.startsWith("</｜｜DSML｜｜")) {
        offset += readDsmlClose(parameterSource, "invoke");
        break;
      }

      const parameter = readDsmlOpen(parameterSource, "parameter");
      const attributes = parameter.attributes.trim();
      const parameterMatch = /^name="([a-zA-Z_][a-zA-Z0-9_]*)"(?:\s+string="(true|false)")?$/.exec(attributes);
      if (!parameterMatch) throw new Error("MODEL_DSML_ATTRIBUTE_INVALID");
      const parameterName = parameterMatch[1]!;
      const stringMode = parameterMatch[2] ?? "true";
      if (Object.prototype.hasOwnProperty.call(parameters, parameterName)) {
        throw new Error("MODEL_DSML_DUPLICATE_PARAMETER");
      }
      offset += parameter.length;

      const closeMarkers = [
        "</｜DSML｜ parameter>",
        "</｜DSML｜parameter>",
        "</｜｜DSML｜｜ parameter>",
        "</｜｜DSML｜｜parameter>"
      ];
      const closing = closeMarkers
        .map(marker => ({ marker, index: source.indexOf(marker, offset) }))
        .filter(item => item.index >= 0)
        .sort((left, right) => left.index - right.index)[0];
      if (!closing) throw new Error("MODEL_DSML_PARAMETER_UNCLOSED");
      const endAt = closing.index;
      const rawValue = source.slice(offset, endAt);
      if (rawValue.length > 16_384) throw new Error("MODEL_DSML_PARAMETER_TOO_LARGE");
      if (stringMode === "true") {
        parameters[parameterName] = rawValue;
      } else {
        try {
          parameters[parameterName] = JSON.parse(rawValue) as unknown;
        } catch {
          throw new Error("MODEL_DSML_PARAMETER_JSON_INVALID");
        }
      }
      offset = endAt + closing.marker.length;
    }

    const argumentsText = JSON.stringify(parameters);
    if (argumentsText.length > 16_384) throw new Error("MODEL_DSML_ARGUMENTS_TOO_LARGE");
    calls.push({
      id: `dsml_${requestId.slice(0, 96)}_${calls.length}`,
      name: toolName,
      arguments: argumentsText
    });
  }

  offset = skipWhitespace(source, offset);
  if (source.startsWith("<｜end▁of▁sentence｜>", offset)) {
    offset += "<｜end▁of▁sentence｜>".length;
    offset = skipWhitespace(source, offset);
  }
  if (offset !== source.length || calls.length === 0) {
    throw new Error("MODEL_DSML_TRAILING_CONTENT_OR_EMPTY");
  }
  return calls;
}

/** Convert normalized Core messages to the OpenAI-compatible wire shape. */
export function serializeModelMessages(
  messages: readonly import("./model.types.js").ModelMessage[]
): ReadonlyArray<Record<string, unknown>> {
  return messages.map(message => {
    if (message.role === "tool") {
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    }
    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map(call => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments }
        }))
      };
    }
    return { role: message.role, content: message.content };
  });
}
