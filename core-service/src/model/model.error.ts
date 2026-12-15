import type { ModelErrorKind } from "./model.types.js";

export class ModelProviderError extends Error {
  readonly kind: ModelErrorKind;
  readonly statusCode: number | null;

  constructor(kind: ModelErrorKind, message: string, statusCode: number | null = null) {
    super(message);
    this.name = "ModelProviderError";
    this.kind = kind;
    this.statusCode = statusCode;
  }
}
