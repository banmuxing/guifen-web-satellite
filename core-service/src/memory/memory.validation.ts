import {
  MEMORY_EVENT_TYPES,
  MEMORY_SENSITIVITIES,
  MEMORY_SOURCE_KINDS,
  MEMORY_SOURCE_TYPES,
  MEMORY_TYPES,
  type CorrectMemoryInput,
  type CreateMemoryInput,
  type MemorySourceInput
} from "./memory.types.js";

const MAX_CONTENT_CODE_POINTS = 8_000;
const MAX_REFERENCE_LENGTH = 2_048;
const MAX_REASON_LENGTH = 240;
const MAX_ACTOR_LENGTH = 80;
const MAX_METHOD_LENGTH = 80;

function isOneOf<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

function isOptionalIsoDate(value: string | null | undefined): boolean {
  return value == null || isIsoDate(value);
}

export function validateMemorySourceInput(source: MemorySourceInput): void {
  if (!isOneOf(MEMORY_SOURCE_KINDS, source.sourceKind)) {
    throw new Error("MEMORY_INVALID_SOURCE_KIND");
  }
  if (!isOneOf(MEMORY_SOURCE_TYPES, source.sourceType)) {
    throw new Error("MEMORY_INVALID_SOURCE_TYPE");
  }
  if (!source.sourceRef.trim() || source.sourceRef.length > MAX_REFERENCE_LENGTH) {
    throw new Error("MEMORY_INVALID_SOURCE_REFERENCE");
  }
  if (source.sourceLocator != null &&
      (!source.sourceLocator.trim() || source.sourceLocator.length > MAX_REFERENCE_LENGTH)) {
    throw new Error("MEMORY_INVALID_SOURCE_LOCATOR");
  }
  if (!isOptionalIsoDate(source.sourceOccurredAt) || !isIsoDate(source.sourceCapturedAt)) {
    throw new Error("MEMORY_INVALID_SOURCE_TIME");
  }
  if (!source.extractionMethod.trim() || source.extractionMethod.length > MAX_METHOD_LENGTH) {
    throw new Error("MEMORY_INVALID_EXTRACTION_METHOD");
  }
}

export function validateCreateMemoryInput(input: CreateMemoryInput): void {
  if (!input.principalId.trim() || input.principalId.length > MAX_ACTOR_LENGTH) {
    throw new Error("MEMORY_INVALID_PRINCIPAL_ID");
  }
  if (!isOneOf(MEMORY_TYPES, input.memoryType)) {
    throw new Error("MEMORY_INVALID_TYPE");
  }
  if (!isOneOf(MEMORY_SENSITIVITIES, input.sensitivity)) {
    throw new Error("MEMORY_INVALID_SENSITIVITY");
  }
  if (input.sensitivity === "secret") {
    throw new Error("MEMORY_SECRET_CANNOT_BE_STORED");
  }
  if (input.sensitivity === "sensitive") {
    throw new Error("MEMORY_SENSITIVE_STORAGE_NOT_YET_SUPPORTED");
  }
  if (typeof input.content !== "string" ||
      !input.content.trim() ||
      Array.from(input.content).length > MAX_CONTENT_CODE_POINTS) {
    throw new Error("MEMORY_INVALID_CONTENT");
  }
  if (input.confidence != null &&
      (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1)) {
    throw new Error("MEMORY_INVALID_CONFIDENCE");
  }
  if (!Number.isInteger(input.importance) || input.importance < 0 || input.importance > 100) {
    throw new Error("MEMORY_INVALID_IMPORTANCE");
  }
  if (!input.changeReason.trim() || input.changeReason.length > MAX_REASON_LENGTH) {
    throw new Error("MEMORY_INVALID_CHANGE_REASON");
  }
  if (!isOptionalIsoDate(input.validFrom) ||
      !isOptionalIsoDate(input.validUntil) ||
      !isOptionalIsoDate(input.expiresAt)) {
    throw new Error("MEMORY_INVALID_TIME");
  }
  if (input.validFrom && input.validUntil && Date.parse(input.validUntil) < Date.parse(input.validFrom)) {
    throw new Error("MEMORY_INVALID_VALID_TIME_RANGE");
  }
  if (input.sources.length === 0 || input.sources.length > 20) {
    throw new Error("MEMORY_INVALID_SOURCE_COUNT");
  }
  for (const source of input.sources) validateMemorySourceInput(source);
}

export function validateMemoryEventType(value: unknown): void {
  if (!isOneOf(MEMORY_EVENT_TYPES, value)) {
    throw new Error("MEMORY_INVALID_EVENT_TYPE");
  }
}


export function validateCorrectMemoryInput(input: CorrectMemoryInput): void {
  if (typeof input.principalId !== "string" || !input.principalId.trim() || input.principalId.length > MAX_ACTOR_LENGTH) {
    throw new Error("MEMORY_INVALID_PRINCIPAL_ID");
  }
  if (typeof input.memoryId !== "string" || !input.memoryId.trim() || input.memoryId.length > 80) {
    throw new Error("MEMORY_INVALID_ID");
  }
  if (typeof input.content !== "string" ||
      !input.content.trim() ||
      Array.from(input.content).length > MAX_CONTENT_CODE_POINTS) {
    throw new Error("MEMORY_INVALID_CONTENT");
  }
  if (input.confidence != null &&
      (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1)) {
    throw new Error("MEMORY_INVALID_CONFIDENCE");
  }
  if (input.importance != null &&
      (!Number.isInteger(input.importance) || input.importance < 0 || input.importance > 100)) {
    throw new Error("MEMORY_INVALID_IMPORTANCE");
  }
  if (typeof input.changeReason !== "string" ||
      !input.changeReason.trim() ||
      input.changeReason.length > MAX_REASON_LENGTH) {
    throw new Error("MEMORY_INVALID_CHANGE_REASON");
  }
  if (!Array.isArray(input.sources) || input.sources.length === 0 || input.sources.length > 20) {
    throw new Error("MEMORY_INVALID_SOURCE_COUNT");
  }
  for (const source of input.sources) {
    validateMemorySourceInput(source);
    if (source.sourceKind !== "user_correction") {
      throw new Error("MEMORY_CORRECTION_REQUIRES_USER_CORRECTION_SOURCE");
    }
  }
}
