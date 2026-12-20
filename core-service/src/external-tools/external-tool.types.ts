/** Hard ceiling shared by the tool registry and cognition scheduler. */
export const MAX_EXTERNAL_TOOL_CALLS_PER_TURN = 8;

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
  /** Safe, allowlisted diagnostic code. Raw exception messages are never exposed. */
  readonly error?: string;
  readonly durationMs: number;
}

export interface ExternalToolPolicy {
  readonly allowedPermissions: ReadonlySet<ExternalToolPermission>;
  readonly maxCallsPerTurn: number;
  readonly defaultTimeoutMs: number;
  readonly maxTimeoutMs: number;
  readonly maxOutputCharacters: number;
  /** Optional per-tool cap overrides, still bounded by each tool's own output limit. */
  readonly maxOutputCharactersByTool?: Readonly<Record<string, number>>;
}
