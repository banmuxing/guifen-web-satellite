import type { ModelMessage, ModelToolDefinition } from "./model.types.js";
import { serializeModelMessages } from "./model.tool-calls.js";

export const OLLAMA_CONTEXT_WINDOW_TOKENS = 4_096;
export const OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS = 384;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ASCII_WORD = /[A-Za-z0-9]/u;

/** Heuristic only: CJK code points count as one, ASCII word characters as a quarter,
 * and punctuation/spacing as a half token. The safety factor covers framing/template
 * overhead; this is not a substitute for the model's tokenizer. */
export function estimateOllamaSerializedTokens(value: string, messageCount = 0): number {
  let estimate = 0;
  for (const character of value) {
    if (CJK.test(character)) estimate += 1;
    else if (ASCII_WORD.test(character) || /\s/u.test(character)) estimate += 0.25;
    else estimate += 0.5;
  }
  return Math.ceil(estimate * 1.15) + messageCount * 4;
}

export interface OllamaContextBudgetResult {
  readonly ok: boolean;
  readonly messages: readonly ModelMessage[];
  readonly estimatedInputTokens: number;
  readonly maxInputTokens: number;
  readonly droppedHistoryMessages: number;
  readonly retainedOptionalContextMessages: number;
}

/** Provider-boundary context guard. Counts serialized messages and tool schemas. */
export function fitOllamaContext(input: {
  readonly messages: readonly ModelMessage[];
  readonly tools?: readonly ModelToolDefinition[];
  readonly maxOutputTokens: number;
}): OllamaContextBudgetResult {
  const maxInputTokens = OLLAMA_CONTEXT_WINDOW_TOKENS - input.maxOutputTokens - OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS;
  const latestUserIndex = input.messages.map(message => message.role).lastIndexOf("user");
  const estimate = (messages: readonly ModelMessage[]): number => {
    const payload = JSON.stringify({
      messages: serializeModelMessages(messages),
      ...(input.tools?.length ? { tools: input.tools } : {})
    });
    return estimateOllamaSerializedTokens(payload, messages.length);
  };
  if (latestUserIndex < 0 || maxInputTokens < 1) {
    return { ok: false, messages: input.messages, estimatedInputTokens: Number.MAX_SAFE_INTEGER, maxInputTokens, droppedHistoryMessages: 0, retainedOptionalContextMessages: 0 };
  }
  const selected = new Set<number>();
  input.messages.forEach((message, index) => {
    // The first two system messages are safety and identity for legacy callers.
    // New callers mark all other required policy messages explicitly.
    const required = message.contextPriority === "required" || (message.role === "system" && index < 2);
    if (index < latestUserIndex && required) selected.add(index);
    if (index >= latestUserIndex) selected.add(index);
  });
  const compose = (): ModelMessage[] => input.messages.filter((_message, index) => selected.has(index));
  let messages = compose();
  let estimatedInputTokens = estimate(messages);
  const optional = input.messages.map((message, index) => ({ message, index }))
    .filter(item => item.index < latestUserIndex && !selected.has(item.index));
  const hasToolProtocol = optional.some(item => item.message.role === "tool" ||
    (item.message.role === "assistant" && !!item.message.toolCalls?.length));
  const groups: number[][] = [];
  if (hasToolProtocol) {
    if (optional.length) groups.push(optional.map(item => item.index));
  } else {
    let cursor = optional.length - 1;
    while (cursor >= 0) {
      const item = optional[cursor]!;
      if (item.message.role === "assistant" && cursor > 0 && optional[cursor - 1]!.message.role === "user") {
        groups.push([optional[cursor - 1]!.index, item.index]);
        cursor -= 2;
      } else {
        groups.push([item.index]);
        cursor -= 1;
      }
    }
  }
  for (const group of groups) {
    group.forEach(index => selected.add(index));
    messages = compose();
    estimatedInputTokens = estimate(messages);
    if (estimatedInputTokens > maxInputTokens) {
      group.forEach(index => selected.delete(index));
      messages = compose();
      estimatedInputTokens = estimate(messages);
      break;
    }
  }
  const firstUserIndex = messages.findIndex(message => message.role === "user");
  return { ok: estimatedInputTokens <= maxInputTokens, messages, estimatedInputTokens, maxInputTokens,
    droppedHistoryMessages: input.messages.length - messages.length,
    retainedOptionalContextMessages: messages.filter((message, index) =>
      index < firstUserIndex && message.contextPriority === "optional").length };
}
