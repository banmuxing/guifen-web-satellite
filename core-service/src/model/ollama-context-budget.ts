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

export interface ModelContextBudgetResult {
  readonly ok: boolean;
  readonly messages: readonly ModelMessage[];
  readonly estimatedInputTokens: number;
  readonly maxInputTokens: number;
  readonly droppedHistoryMessages: number;
  readonly retainedOptionalContextMessages: number;
}

/** Provider-neutral input fitter. It preserves mandatory policy, the latest user turn,
 * tool protocol/evidence, and removes optional context/history from oldest to newest.
 * The estimate is a heuristic, not a substitute for the provider tokenizer. */
export function fitModelContext(input: {
  readonly messages: readonly ModelMessage[];
  readonly tools?: readonly ModelToolDefinition[];
  readonly maxInputTokens: number;
}): ModelContextBudgetResult {
  const maxInputTokens = input.maxInputTokens;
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
    const required = message.contextPriority === "required" || (message.role === "system" && index < 2) ||
      index === latestUserIndex || message.role === "tool" ||
      (message.role === "assistant" && (message.toolCalls?.length ?? 0) > 0);
    if (required) selected.add(index);
  });
  const compose = (): ModelMessage[] => input.messages.filter((_message, index) => selected.has(index));
  let messages = compose();
  let estimatedInputTokens = estimate(messages);
  const optional = input.messages.map((message, index) => ({ message, index }))
    .filter(item => item.index < latestUserIndex && !selected.has(item.index));
  const groups: number[][] = [];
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

export const OLLAMA_CONTEXT_WINDOW_TOKENS = 4_096;
export const OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS = 384;
export const OLLAMA_MAX_INPUT_TOKENS = 12_288;

/** Ollama's application input ceiling is clamped to the configured server context
 * after reserving the requested output and a safety margin. */
export function fitOllamaContext(input: {
  readonly messages: readonly ModelMessage[];
  readonly tools?: readonly ModelToolDefinition[];
  readonly maxOutputTokens: number;
  readonly contextWindowTokens?: number;
  readonly safetyMarginTokens?: number;
  readonly maxInputTokens?: number;
}): ModelContextBudgetResult {
  const windowTokens = input.contextWindowTokens ?? OLLAMA_CONTEXT_WINDOW_TOKENS;
  const safetyMarginTokens = input.safetyMarginTokens ?? OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS;
  const applicationInputCeiling = input.maxInputTokens ?? OLLAMA_MAX_INPUT_TOKENS;
  const providerInputLimit = windowTokens - input.maxOutputTokens - safetyMarginTokens;
  return fitModelContext({
    messages: input.messages,
    ...(input.tools === undefined ? {} : { tools: input.tools }),
    maxInputTokens: Math.min(applicationInputCeiling, providerInputLimit)
  });
}
