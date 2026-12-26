import { ModelProviderError } from "./model.error.js";
import type { ModelProvider } from "./model.provider.js";
import { ModelRequestValidationError, validateModelRequest } from "./model.validation.js";
import type { ModelMessage, ModelRequest, ModelRequestAuditHooks, ModelResponse, ModelStreamEvent, ModelToolDefinition } from "./model.types.js";
import type { ModelRuntimeConfig } from "./runtime-config.js";
import { fitModelContext, fitOllamaContext } from "./ollama-context-budget.js";
import type { ModelRouteDecision, ModelRoutingInput, ModelTaskType } from "./model-routing.js";

// Research answers need room to synthesize multi-source evidence. This server-owned
// budget is separate from the normal chat default and is never caller-selectable.
const RESEARCH_MAX_OUTPUT_TOKENS = 8_192;
const PLANNING_MAX_OUTPUT_TOKENS = 2_048;
const DEEPSEEK_CHAT_MAX_INPUT_TOKENS = 20_480;
const DEEPSEEK_RESEARCH_MAX_INPUT_TOKENS = 32_768;
// Ollama output budgets are task-aware. The final ceiling also reserves room for
// mandatory input, tool schemas, and the configured safety margin in the model context.
const OLLAMA_CHAT_MAX_OUTPUT_TOKENS = 1_024;
const OLLAMA_PLANNING_MAX_OUTPUT_TOKENS = 2_048;
const OLLAMA_RESEARCH_MAX_OUTPUT_TOKENS = 4_096;
const OLLAMA_MIN_INPUT_RESERVE_TOKENS = 1_024;

function ollamaOutputBudget(
  requestedTokens: number,
  taskType: ModelTaskType | undefined,
  contextWindowTokens: number,
  safetyMarginTokens: number
): number {
  const taskCeiling = taskType === "research"
    ? OLLAMA_RESEARCH_MAX_OUTPUT_TOKENS
    : taskType === "planning" || taskType === "complex_reasoning"
      ? OLLAMA_PLANNING_MAX_OUTPUT_TOKENS
      : OLLAMA_CHAT_MAX_OUTPUT_TOKENS;
  const contextCeiling = Math.max(
    256,
    contextWindowTokens - safetyMarginTokens - OLLAMA_MIN_INPUT_RESERVE_TOKENS
  );
  // High-complexity tasks must be able to rise above the ordinary chat default.
  // The task ceiling remains a hard cap, and the context ceiling always wins.
  const taskMinimum = taskType === "research" || taskType === "planning" || taskType === "complex_reasoning"
    ? taskCeiling
    : 0;
  return Math.min(Math.max(requestedTokens, taskMinimum), taskCeiling, contextCeiling);
}

export interface ModelInvocation {
  readonly requestId: string;
  readonly messages: readonly ModelMessage[];
  readonly signal?: AbortSignal;
  readonly tools?: readonly ModelToolDefinition[];
  readonly webSearch?: boolean;
  readonly allowUnexposedToolCalls?: boolean;
  readonly taskType?: ModelTaskType;
}

export class ModelService {
  private activeModelId: string;
  private routingResolver: ((input: ModelRoutingInput) => ModelRouteDecision) | null = null;
  private preflightGuard: ((modelId: string, requestId: string, providerId: string) => void | Promise<void>) | null = null;
  private requestAuditFactory: ((request: ModelRequest, providerId: string) => ModelRequestAuditHooks) | null = null;

  constructor(
    private provider: ModelProvider,
    private readonly config: Pick<
      ModelRuntimeConfig,
      "deepseekModelId" | "defaultTimeoutMs" | "reasoningTimeoutMs" | "researchTimeoutMs" | "defaultMaxOutputTokens" | "defaultReasoning" | "defaultTemperature" | "ollamaContextWindowTokens" | "ollamaContextSafetyMarginTokens" | "ollamaMaxInputTokens"
    >
  ) {
    this.activeModelId = config.deepseekModelId;
  }

  setRoutingResolver(resolver: ((input: ModelRoutingInput) => ModelRouteDecision) | null): void {
    this.routingResolver = resolver;
  }

  setPreflightGuard(guard: ((modelId: string, requestId: string, providerId: string) => void | Promise<void>) | null): void {
    this.preflightGuard = guard;
  }

  setRequestAuditFactory(factory: ((request: ModelRequest, providerId: string) => ModelRequestAuditHooks) | null): void {
    this.requestAuditFactory = factory;
  }

  private withAudit(request: ModelRequest, provider: ModelProvider): ModelRequest {
    if (!this.requestAuditFactory) return request;
    try { return { ...request, audit: this.requestAuditFactory(request, provider.providerId) }; }
    catch { return request; }
  }

  setProvider(provider: ModelProvider): void {
    if (!provider || typeof provider.generate !== "function" || typeof provider.stream !== "function") {
      throw new ModelProviderError("configuration_error", "Model provider is invalid");
    }
    this.provider = provider;
  }

  get providerId(): string {
    return this.provider.providerId;
  }

  get supportsNativeWebSearch(): boolean {
    return this.provider.providerId === "deepseek" && this.provider.supportsNativeWebSearch === true && this.activeModelId === "deepseek-flash";
  }

  get selectedModelId(): string {
    return this.activeModelId;
  }

  setSelectedModelId(modelId: string): void {
    if (typeof modelId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(modelId)) {
      throw new ModelProviderError("configuration_error", "Selected model ID is invalid");
    }
    this.activeModelId = modelId;
  }

  private createRequest(input: ModelInvocation, stream: boolean, maxOutputTokens = this.config.defaultMaxOutputTokens, routing?: ModelRouteDecision, selectedModelId = this.activeModelId, maxInputTokens = DEEPSEEK_CHAT_MAX_INPUT_TOKENS, timeoutMs = this.config.defaultTimeoutMs) {
    const context = this.provider.providerId === "ollama"
      ? fitOllamaContext({
          messages: input.messages, ...(input.tools === undefined ? {} : { tools: input.tools }), maxOutputTokens,
          contextWindowTokens: this.config.ollamaContextWindowTokens,
          safetyMarginTokens: this.config.ollamaContextSafetyMarginTokens,
          maxInputTokens: this.config.ollamaMaxInputTokens
        })
      : this.provider.providerId === "deepseek"
        ? fitModelContext({ messages: input.messages, ...(input.tools === undefined ? {} : { tools: input.tools }), maxInputTokens })
        : { ok: true as const, messages: input.messages };
    if (!context.ok) {
      const diagnosticPrefix = this.provider.providerId === "ollama" ? "OLLAMA_CONTEXT_BUDGET" : "DEEPSEEK_CONTEXT_BUDGET";
      const diagnosticCode = `${diagnosticPrefix}_EXCEEDED_ESTIMATED_${context.estimatedInputTokens}_MAX_INPUT_${context.maxInputTokens}`;
      if (this.requestAuditFactory) {
        try {
          const auditRequest: ModelRequest = {
            requestId: input.requestId,
            model: routing?.selectedModelId ?? selectedModelId,
            messages: context.messages,
            maxOutputTokens,
            reasoning: routing?.reasoningMode ?? this.config.defaultReasoning,
            stream,
            timeoutMs,
            ...(this.config.defaultTemperature === undefined ? {} : { temperature: this.config.defaultTemperature }),
            ...(input.signal === undefined ? {} : { signal: input.signal }),
            ...(input.tools === undefined ? {} : { tools: input.tools }),
            ...(input.webSearch === undefined ? {} : { webSearch: input.webSearch }),
            ...(input.allowUnexposedToolCalls === undefined ? {} : { allowUnexposedToolCalls: input.allowUnexposedToolCalls })
          };
          this.requestAuditFactory(auditRequest, this.provider.providerId)
            .onFailure("request_rejected", diagnosticCode);
        } catch { /* Preflight audit must never change the rejection decision. */ }
      }
      throw new ModelProviderError("request_rejected", "Model request exceeds the safe input context budget", null, diagnosticCode);
    }
    const validated = validateModelRequest({
      requestId: input.requestId,
      model: routing?.selectedModelId ?? selectedModelId,
      messages: context.messages,
      maxOutputTokens,
      reasoning: routing?.reasoningMode ?? this.config.defaultReasoning,
      stream,
      timeoutMs,
      ...(this.config.defaultTemperature === undefined ? {} : { temperature: this.config.defaultTemperature }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(input.tools === undefined ? {} : { tools: input.tools }),
      ...(input.webSearch === undefined ? {} : { webSearch: input.webSearch }),
      ...(input.allowUnexposedToolCalls === undefined ? {} : { allowUnexposedToolCalls: input.allowUnexposedToolCalls }),
    });
    return routing === undefined ? validated : { ...validated, routing };
  }

  private async generateWithOutputBudget(input: ModelInvocation, maxOutputTokens: number, maxInputTokens = DEEPSEEK_CHAT_MAX_INPUT_TOKENS): Promise<ModelResponse> {
    const provider = this.provider;
    const selectedModelId = this.activeModelId;
    let request;
    try {
      const routing = this.routingResolver?.({ requestId: input.requestId, providerId: provider.providerId,
        selectedModelId, messages: input.messages,
        ...(input.taskType === undefined ? {} : { taskType: input.taskType }),
        ...(input.tools === undefined ? {} : { tools: input.tools }), ...(input.webSearch === undefined ? {} : { webSearch: input.webSearch }) });
      const routedOutputBudget = routing?.maxOutputTokens === undefined ? maxOutputTokens : Math.max(maxOutputTokens, routing.maxOutputTokens);
      const taskType = routing?.taskType ?? input.taskType;
      const timeoutMs = taskType === "research"
        ? (this.config.researchTimeoutMs ?? Math.max(this.config.defaultTimeoutMs, 180_000))
        : taskType === "planning" || taskType === "complex_reasoning"
          ? (this.config.reasoningTimeoutMs ?? Math.max(this.config.defaultTimeoutMs, 120_000))
          : this.config.defaultTimeoutMs;
      const providerOutputBudget = provider.providerId === "ollama"
        ? ollamaOutputBudget(
            routedOutputBudget,
            taskType,
            this.config.ollamaContextWindowTokens ?? 4_096,
            this.config.ollamaContextSafetyMarginTokens ?? 384
          )
        : routedOutputBudget;
      request = this.createRequest(input, false, providerOutputBudget, routing, selectedModelId, maxInputTokens, timeoutMs);
    } catch (error) {
      if (error instanceof ModelRequestValidationError) {
        throw new ModelProviderError("request_rejected", "Model invocation was invalid");
      }
      throw error;
    }
    if (this.preflightGuard) await this.preflightGuard(request.model, request.requestId, provider.providerId);
    const auditedRequest = this.withAudit(request, provider);
    try {
      const response = await provider.generate(auditedRequest);
      try { auditedRequest.audit?.onComplete(response); } catch { /* Audit failure must not fail a model response. */ }
      return response;
    } catch (error) {
      try { auditedRequest.audit?.onFailure(
        error instanceof ModelProviderError ? error.kind : "unknown",
        error instanceof ModelProviderError ? error.diagnosticCode ?? undefined : undefined
      ); } catch { /* Best-effort audit only. */ }
      throw error;
    }
  }

  async generate(input: ModelInvocation): Promise<ModelResponse> {
    return this.generateWithOutputBudget(input, this.config.defaultMaxOutputTokens);
  }

  /**
   * Server-owned output policy for evidence synthesis. Callers cannot pass an
   * arbitrary token count; ordinary chat continues to use the configured default.
   */
  async generatePlanning(input: ModelInvocation): Promise<ModelResponse> {
    return this.generateWithOutputBudget({ ...input, taskType: input.taskType ?? "planning" }, PLANNING_MAX_OUTPUT_TOKENS);
  }

  async generateResearch(input: ModelInvocation): Promise<ModelResponse> {
    return this.generateWithOutputBudget(
      { ...input, taskType: input.taskType ?? "research" },
      Math.max(this.config.defaultMaxOutputTokens, RESEARCH_MAX_OUTPUT_TOKENS),
      DEEPSEEK_RESEARCH_MAX_INPUT_TOKENS
    );
  }

  async *stream(input: ModelInvocation): AsyncIterable<ModelStreamEvent> {
    const provider = this.provider;
    const selectedModelId = this.activeModelId;
    let request;
    try {
      const routing = this.routingResolver?.({ requestId: input.requestId, providerId: provider.providerId,
        selectedModelId, messages: input.messages,
        ...(input.taskType === undefined ? {} : { taskType: input.taskType }),
        ...(input.tools === undefined ? {} : { tools: input.tools }), ...(input.webSearch === undefined ? {} : { webSearch: input.webSearch }) });
      const routedOutputBudget = routing?.maxOutputTokens === undefined ? this.config.defaultMaxOutputTokens : Math.max(this.config.defaultMaxOutputTokens, routing.maxOutputTokens);
      const taskType = routing?.taskType ?? input.taskType;
      const timeoutMs = taskType === "research"
        ? (this.config.researchTimeoutMs ?? Math.max(this.config.defaultTimeoutMs, 180_000))
        : taskType === "planning" || taskType === "complex_reasoning"
          ? (this.config.reasoningTimeoutMs ?? Math.max(this.config.defaultTimeoutMs, 120_000))
          : this.config.defaultTimeoutMs;
      const providerOutputBudget = provider.providerId === "ollama"
        ? ollamaOutputBudget(
            routedOutputBudget,
            taskType,
            this.config.ollamaContextWindowTokens ?? 4_096,
            this.config.ollamaContextSafetyMarginTokens ?? 384
          )
        : routedOutputBudget;
      request = this.createRequest(input, true, providerOutputBudget, routing, selectedModelId, DEEPSEEK_CHAT_MAX_INPUT_TOKENS, timeoutMs);
    } catch (error) {
      if (error instanceof ModelRequestValidationError) {
        yield {
          type: "failed",
          requestId: typeof input?.requestId === "string" ? input.requestId.slice(0, 128) : "invalid-request",
          kind: "request_rejected",
          message: "Model invocation was invalid"
        };
        return;
      }
      yield {
        type: "failed",
        requestId: typeof input?.requestId === "string" ? input.requestId.slice(0, 128) : "invalid-request",
        kind: error instanceof ModelProviderError ? error.kind : "unknown",
        message: error instanceof ModelProviderError && error.kind === "request_rejected"
          ? "Model invocation blocked by Core context policy"
          : "Model invocation failed unexpectedly"
      };
      return;
    }
    if (this.preflightGuard) {
      try {
        await this.preflightGuard(request.model, request.requestId, provider.providerId);
      } catch (error) {
        yield {
          type: "failed",
          requestId: request.requestId,
          kind: error instanceof ModelProviderError ? error.kind : "request_rejected",
          message: "Model invocation blocked by Core policy"
        };
        return;
      }
    }
    const auditedRequest = this.withAudit(request, provider);
    try {
      for await (const event of provider.stream(auditedRequest)) {
        if (event.type === "completed") {
          try { auditedRequest.audit?.onComplete(event); } catch { /* Best-effort audit only. */ }
        } else if (event.type === "failed") {
          try { auditedRequest.audit?.onFailure(event.kind); } catch { /* Best-effort audit only. */ }
        }
        yield event;
      }
    } catch (error) {
      try { auditedRequest.audit?.onFailure(error instanceof ModelProviderError ? error.kind : "unknown"); } catch { /* Best-effort audit only. */ }
      throw error;
    }
  }
}
