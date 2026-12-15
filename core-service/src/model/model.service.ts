import { ModelProviderError } from "./model.error.js";
import type { ModelProvider } from "./model.provider.js";
import { ModelRequestValidationError, validateModelRequest } from "./model.validation.js";
import type { ModelMessage, ModelResponse, ModelStreamEvent } from "./model.types.js";
import type { ModelRuntimeConfig } from "./runtime-config.js";

export interface ModelInvocation {
  readonly requestId: string;
  readonly messages: readonly ModelMessage[];
  readonly signal?: AbortSignal;
}

export class ModelService {
  constructor(
    private readonly provider: ModelProvider,
    private readonly config: Pick<
      ModelRuntimeConfig,
      "deepseekModelId" | "defaultTimeoutMs" | "defaultMaxOutputTokens" | "defaultReasoning" | "defaultTemperature"
    >
  ) {}

  private createRequest(input: ModelInvocation, stream: boolean) {
    return validateModelRequest({
      requestId: input.requestId,
      model: "default",
      messages: input.messages,
      maxOutputTokens: this.config.defaultMaxOutputTokens,
      reasoning: this.config.defaultReasoning,
      stream,
      timeoutMs: this.config.defaultTimeoutMs,
      ...(this.config.defaultTemperature === undefined ? {} : { temperature: this.config.defaultTemperature }),
      ...(input.signal === undefined ? {} : { signal: input.signal })
    });
  }

  async generate(input: ModelInvocation): Promise<ModelResponse> {
    let request;
    try {
      request = this.createRequest(input, false);
    } catch (error) {
      if (error instanceof ModelRequestValidationError) {
        throw new ModelProviderError("request_rejected", "Model invocation was invalid");
      }
      throw error;
    }
    return this.provider.generate(request);
  }

  async *stream(input: ModelInvocation): AsyncIterable<ModelStreamEvent> {
    let request;
    try {
      request = this.createRequest(input, true);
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
        kind: "unknown",
        message: "Model invocation failed unexpectedly"
      };
      return;
    }
    yield* this.provider.stream(request);
  }
}
