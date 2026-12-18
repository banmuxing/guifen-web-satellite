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
