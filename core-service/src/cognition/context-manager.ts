import type { ModelMessage } from "../model/model.types.js";

export const CONTEXT_POLICY_VERSION = 1;
export const CONTEXT_MAX_CHARACTERS = 16_000;

export interface ContextAssemblyInput {
  readonly safetyContext: string;
  readonly identityContext: string;
  readonly memoryMessage: ModelMessage | null;
  readonly continuityMessage?: ModelMessage | null;
  readonly history: readonly ModelMessage[];
  readonly maxCharacters?: number;
}

export interface ContextAssemblySuccess {
  readonly ok: true;
  readonly policyVersion: number;
  readonly messages: readonly ModelMessage[];
  readonly characterCount: number;
  readonly retainedHistoryMessages: number;
  readonly droppedHistoryMessages: number;
  readonly memoryIncluded: boolean;
  readonly continuityIncluded: boolean;
}

export interface ContextAssemblyFailure {
  readonly ok: false;
  readonly policyVersion: number;
  readonly errorCode: "CONTEXT_CURRENT_USER_MESSAGE_MISSING" | "CONTEXT_REQUIRED_SECTIONS_EXCEED_BUDGET";
}

export type ContextAssemblyResult = ContextAssemblySuccess | ContextAssemblyFailure;

function messageCharacters(message: ModelMessage): number {
  return Array.from(message.content).length;
}

function historyGroups(history: readonly ModelMessage[]): ModelMessage[][] {
  const groups: ModelMessage[][] = [];
  let index = history.length - 1;
  while (index >= 0) {
    const current = history[index];
    if (!current) break;
    if (current.role === "assistant" && index > 0 && history[index - 1]?.role === "user") {
      groups.push([history[index - 1]!, current]);
      index -= 2;
      continue;
    }
    if (current.role === "assistant") {
      index -= 1;
      continue;
    }
    groups.push([current]);
    index -= 1;
  }
  return groups;
}

/**
 * Assemble a deterministic, immutable provider-neutral context snapshot.
 * Character limits are a conservative transport guard, not a Tokenizer.
 */
export function assembleContext(input: ContextAssemblyInput): ContextAssemblyResult {
  const maxCharacters = input.maxCharacters ?? CONTEXT_MAX_CHARACTERS;
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1) {
    throw new Error("CONTEXT_INVALID_CHARACTER_BUDGET");
  }
  const current = input.history.at(-1);
  if (!current || current.role !== "user") {
    return { ok: false, policyVersion: CONTEXT_POLICY_VERSION, errorCode: "CONTEXT_CURRENT_USER_MESSAGE_MISSING" };
  }

  const safety: ModelMessage = { role: "system", content: input.safetyContext, contextPriority: "required" };
  const identity: ModelMessage = { role: "system", content: input.identityContext, contextPriority: "required" };
  const requiredMessages = [safety, identity, current];
  let usedCharacters = requiredMessages.reduce((sum, message) => sum + messageCharacters(message), 0);
  if (usedCharacters > maxCharacters) {
    return { ok: false, policyVersion: CONTEXT_POLICY_VERSION, errorCode: "CONTEXT_REQUIRED_SECTIONS_EXCEED_BUDGET" };
  }

  let continuityIncluded = false;
  if (input.continuityMessage) {
    const continuityCharacters = messageCharacters(input.continuityMessage);
    if (usedCharacters + continuityCharacters <= maxCharacters) {
      usedCharacters += continuityCharacters;
      continuityIncluded = true;
    }
  }

  let memoryIncluded = false;
  if (input.memoryMessage) {
    const memoryCharacters = messageCharacters(input.memoryMessage);
    if (usedCharacters + memoryCharacters <= maxCharacters) {
      usedCharacters += memoryCharacters;
      memoryIncluded = true;
    }
  }

  const selectedGroups: ModelMessage[][] = [];
  const previousHistory = input.history.slice(0, -1);
  for (const group of historyGroups(previousHistory)) {
    const groupCharacters = group.reduce((sum, message) => sum + messageCharacters(message), 0);
    if (usedCharacters + groupCharacters > maxCharacters) break;
    selectedGroups.push(group);
    usedCharacters += groupCharacters;
  }
  const retainedHistory = selectedGroups.reverse().flat().map(message => ({ ...message, contextPriority: "optional" as const }));
  const messages: ModelMessage[] = [
    safety,
    identity,
    ...(continuityIncluded && input.continuityMessage ? [{ ...input.continuityMessage, contextPriority: "optional" as const }] : []),
    ...(memoryIncluded && input.memoryMessage ? [{ ...input.memoryMessage, contextPriority: "optional" as const }] : []),
    ...retainedHistory,
    { ...current, contextPriority: "required" },
  ];
  return {
    ok: true,
    policyVersion: CONTEXT_POLICY_VERSION,
    messages,
    characterCount: usedCharacters,
    retainedHistoryMessages: retainedHistory.length + 1,
    droppedHistoryMessages: input.history.length - (retainedHistory.length + 1),
    memoryIncluded,
    continuityIncluded
  };
}
