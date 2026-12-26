import type { ModelRouteDecision } from "./model-routing.js";

export type ModelRole = "system" | "user" | "assistant" | "tool";

export interface ModelToolDefinition {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  };
}

export interface ModelCitation {
  readonly url: string;
  readonly title: string | null;
  readonly startIndex?: number;
  readonly endIndex?: number;
}

export interface ModelResearchSource {
  readonly url: string;
  readonly title: string | null;
  readonly sourceType: "search" | "page";
  readonly snippet: string | null;
  readonly siteName: string | null;
  readonly publishedAt: string | null;
}

export interface ModelProviderToolCallSummary {
  readonly type: string;
  readonly kind: string | null;
  readonly status: string | null;
  readonly sourceCount: number;
}

export interface ModelToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

export interface ModelMessage {
  readonly role: ModelRole;
  /** Internal context-retention hint; never serialized to a model provider. */
  readonly contextPriority?: "required" | "optional";
  readonly content: string;
  readonly toolCallId?: string;
  readonly toolCalls?: readonly ModelToolCall[];
}

export type ModelReasoningMode = "disabled" | "enabled";

export interface ModelUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
  readonly cacheHitInputTokens: number | null;
  readonly cacheMissInputTokens: number | null;
  readonly reasoningTokens: number | null;
}

export type ModelErrorKind =
  | "configuration_error"
  | "authentication_error"
  | "rate_limited"
  | "provider_unavailable"
  | "request_rejected"
  | "timeout"
  | "cancelled"
  | "response_invalid"
  | "unknown";

export interface ModelRequestAuditHooks {
  readonly onDispatch: (body: string) => void;
  readonly onHttpResponse: (status: number) => void;
  readonly onComplete: (result: ModelResponse | ModelStreamEvent) => void;
  readonly onFailure: (kind: string, diagnosticCode?: string) => void;
}

export interface ModelRequest {
  readonly requestId: string;
  readonly model: string;
  readonly messages: readonly ModelMessage[];
  readonly maxOutputTokens: number;
  readonly reasoning: ModelReasoningMode;
  readonly stream: boolean;
  readonly timeoutMs: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
  readonly tools?: readonly ModelToolDefinition[];
  readonly webSearch?: boolean;
  /** Allow parsing (never executing) stale tool calls only after Core exhausts its tool budget. */
  readonly allowUnexposedToolCalls?: boolean;
  /** Internal audit callbacks; never serialized into provider payloads. */
  readonly audit?: ModelRequestAuditHooks;
  readonly routing?: ModelRouteDecision;
}

export interface ModelResponse {
  readonly requestId: string;
  readonly provider: string;
  readonly model: string;
  readonly providerResponseId: string | null;
  readonly text: string;
  readonly finishReason: string | null;
  readonly usage: ModelUsage;
  readonly durationMs: number;
  readonly toolCalls?: readonly ModelToolCall[];
  readonly citations?: readonly ModelCitation[];
  readonly researchSources?: readonly ModelResearchSource[];
  /** Bounded metadata about provider-native tools; never includes arguments or page content. */
  readonly providerToolCalls?: readonly ModelProviderToolCallSummary[];
}

export type ModelStreamEvent =
  | {
      readonly type: "text_delta";
      readonly requestId: string;
      readonly text: string;
    }
  | {
      readonly type: "completed";
      readonly requestId: string;
      readonly provider: string;
      readonly model: string;
      readonly providerResponseId: string | null;
      readonly finishReason: string | null;
      readonly usage: ModelUsage;
      readonly durationMs: number;
    }
  | {
      readonly type: "failed";
      readonly requestId: string;
      readonly kind: ModelErrorKind;
      readonly message: string;
    };
