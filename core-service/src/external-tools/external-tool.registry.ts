import type {
  ExternalToolDefinition,
  ExternalToolExecutionContext,
  ExternalToolPolicy,
  ExternalToolResult
} from "./external-tool.types.js";

const DEFAULT_POLICY: ExternalToolPolicy = {
  allowedPermissions: new Set(["public_read"]),
  maxCallsPerTurn: 4,
  defaultTimeoutMs: 8_000,
  maxTimeoutMs: 15_000,
  maxOutputCharacters: 3_500
};

export class ExternalToolRegistry {
  private readonly tools = new Map<string, ExternalToolDefinition<unknown, unknown>>();

  private readonly policy: ExternalToolPolicy;

  constructor(policy: ExternalToolPolicy = DEFAULT_POLICY) {
    const positiveIntegers = [
      policy.maxCallsPerTurn,
      policy.defaultTimeoutMs,
      policy.maxTimeoutMs,
      policy.maxOutputCharacters
    ];
    if (positiveIntegers.some(value => !Number.isSafeInteger(value) || value <= 0)) {
      throw new Error("EXTERNAL_TOOL_POLICY_INVALID");
    }
    if (policy.defaultTimeoutMs > policy.maxTimeoutMs ||
      policy.allowedPermissions.size === 0 ||
      [...policy.allowedPermissions].some(permission => permission !== "public_read")) {
      throw new Error("EXTERNAL_TOOL_POLICY_INVALID");
    }
    this.policy = {
      ...policy,
      allowedPermissions: new Set(policy.allowedPermissions)
    };
  }

  register<TInput, TOutput>(tool: ExternalToolDefinition<TInput, TOutput>): void {
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.id)) {
      throw new Error("EXTERNAL_TOOL_ID_INVALID");
    }
    if (this.tools.has(tool.id)) throw new Error("EXTERNAL_TOOL_ALREADY_REGISTERED");
    if (tool.permission !== "public_read" || tool.trust !== "untrusted_public_data") {
      throw new Error("EXTERNAL_TOOL_PERMISSION_UNSUPPORTED");
    }
    this.tools.set(tool.id, tool as ExternalToolDefinition<unknown, unknown>);
  }

  list(): ReadonlyArray<Pick<ExternalToolDefinition, "id" | "description" | "permission" | "trust" | "parameters">> {
    return [...this.tools.values()].map(({ id, description, permission, trust, parameters }) => ({
      id, description, permission, trust, parameters
    }));
  }

  async execute(
    toolId: string,
    input: unknown,
    context: ExternalToolExecutionContext,
    callCount: number
  ): Promise<ExternalToolResult> {
    const startedAt = Date.now();
    const tool = this.tools.get(toolId);
    const result = (ok: boolean, error?: ExternalToolResult["error"], data?: unknown): ExternalToolResult => ({
      toolId, ok, trust: "untrusted_public_data",
      ...(data === undefined ? {} : { data }),
      ...(error === undefined ? {} : { error }),
      durationMs: Math.max(0, Date.now() - startedAt)
    });

    if (!tool) return result(false, "TOOL_NOT_FOUND");
    if (!this.policy.allowedPermissions.has(tool.permission)) return result(false, "TOOL_PERMISSION_DENIED");
    if (!Number.isInteger(callCount) || callCount < 0 || callCount >= this.policy.maxCallsPerTurn) {
      return result(false, "TOOL_PERMISSION_DENIED");
    }
    if (!tool.inputSchema(input)) return result(false, "TOOL_INPUT_INVALID");
    if (context.signal.aborted) return result(false, "TOOL_CANCELLED");

    if (tool.timeoutMs !== undefined && (!Number.isSafeInteger(tool.timeoutMs) || tool.timeoutMs <= 0)) {
      return result(false, "TOOL_EXECUTION_FAILED");
    }
    if (tool.maxOutputCharacters !== undefined &&
      (!Number.isSafeInteger(tool.maxOutputCharacters) || tool.maxOutputCharacters <= 0)) {
      return result(false, "TOOL_EXECUTION_FAILED");
    }
    const timeoutMs = Math.min(
      tool.timeoutMs ?? this.policy.defaultTimeoutMs,
      this.policy.maxTimeoutMs
    );
    const controller = new AbortController();
    const abort = () => controller.abort(context.signal.reason);
    context.signal.addEventListener("abort", abort, { once: true });

    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const execution = Promise.resolve().then(() =>
        tool.execute(input, { ...context, signal: controller.signal })
      );
      const deadline = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          timedOut = true;
          controller.abort(new Error("TOOL_TIMEOUT"));
          reject(new Error("TOOL_TIMEOUT"));
        }, timeoutMs);
      });
      const cancellation = new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("TOOL_CANCELLED")), { once: true });
      });
      const data = await Promise.race([execution, deadline, cancellation]);
      let serialized: string;
      try {
        serialized = JSON.stringify(data);
      } catch {
        return result(false, "TOOL_EXECUTION_FAILED");
      }
      if (serialized === undefined || Buffer.byteLength(serialized, "utf8") > Math.min(
        tool.maxOutputCharacters ?? this.policy.maxOutputCharacters,
        this.policy.maxOutputCharacters
      )) return result(false, "TOOL_OUTPUT_TOO_LARGE");
      return result(true, undefined, data);
    } catch {
      if (timedOut) return result(false, "TOOL_TIMEOUT");
      if (context.signal.aborted) return result(false, "TOOL_CANCELLED");
      return result(false, "TOOL_EXECUTION_FAILED");
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      context.signal.removeEventListener("abort", abort);
    }
  }
}
