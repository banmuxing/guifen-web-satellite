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
  readonly startIndex?: number | null;
  readonly endIndex?: number | null;
}

export interface ModelResearchSource {
  readonly url: string;
  readonly title: string | null;
  readonly siteName: string | null;
  readonly snippet: string | null;
  readonly publishedAt: string | null;
  readonly kind: "search_result" | "opened_page" | "read_link";
}

export interface ModelResearchCall {
  readonly kind: string;
  readonly action: string;
  readonly status: string;
  readonly url: string | null;
  readonly queries: readonly string[];
  readonly sources: readonly ModelResearchSource[];
  readonly page: ModelResearchSource | null;
  readonly errorCode: string | null;
}

export interface ModelResearchEvidence {
  readonly calls: readonly ModelResearchCall[];
  readonly sources: readonly ModelResearchSource[];
  readonly searchCount: number;
  readonly fetchCount: number;
}

export interface ModelToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

export interface ModelMessage {
  readonly role: ModelRole;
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
  readonly researchEvidence?: ModelResearchEvidence;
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
