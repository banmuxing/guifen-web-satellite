import type { ModelRequest, ModelResponse, ModelStreamEvent } from "./model.types.js";

export interface ModelProvider {
  readonly providerId: string;
  readonly supportsNativeWebSearch?: boolean;
  generate(request: ModelRequest): Promise<ModelResponse>;
  stream(request: ModelRequest): AsyncIterable<ModelStreamEvent>;
}
