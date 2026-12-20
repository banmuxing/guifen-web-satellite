import type { ModelErrorKind } from "./model.types.js";

export class ModelProviderError extends Error {
  readonly kind: ModelErrorKind;
  readonly statusCode: number | null;
  readonly diagnosticCode: string | null;

  constructor(kind: ModelErrorKind, message: string, statusCode: number | null = null, diagnosticCode: string | null = null) {
    super(message);
    this.name = "ModelProviderError";
    this.kind = kind;
    this.statusCode = statusCode;
    this.diagnosticCode = diagnosticCode;
  }
}
