export type ExternalToolTrust = "untrusted_public_data";
export type ExternalToolPermission = "public_read";

export interface ExternalToolDefinition<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly description: string;
  readonly permission: ExternalToolPermission;
  readonly trust: ExternalToolTrust;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly inputSchema: (value: unknown) => value is TInput;
  readonly execute: (input: TInput, context: ExternalToolExecutionContext) => Promise<TOutput>;
  readonly timeoutMs?: number;
  readonly maxOutputCharacters?: number;
}

export interface ExternalToolExecutionContext {
  readonly requestId: string;
  readonly signal: AbortSignal;
}

export interface ExternalToolResult {
  readonly toolId: string;
  readonly ok: boolean;
  readonly trust: ExternalToolTrust;
  readonly data?: unknown;
  readonly error?: "TOOL_NOT_FOUND" | "TOOL_PERMISSION_DENIED" | "TOOL_INPUT_INVALID" |
    "TOOL_TIMEOUT" | "TOOL_CANCELLED" | "TOOL_EXECUTION_FAILED" | "TOOL_OUTPUT_TOO_LARGE";
  readonly durationMs: number;
}

export interface ExternalToolPolicy {
  readonly allowedPermissions: ReadonlySet<ExternalToolPermission>;
  readonly maxCallsPerTurn: number;
  readonly defaultTimeoutMs: number;
  readonly maxTimeoutMs: number;
  readonly maxOutputCharacters: number;
}
