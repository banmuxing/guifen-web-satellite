export const MEMORY_TYPES = [
  "personal_fact",
  "preference",
  "relationship",
  "commitment",
  "project"
] as const;

export type MemoryType = (typeof MEMORY_TYPES)[number];

export const MEMORY_STATUSES = [
  "proposed",
  "active",
  "superseded",
  "retracted"
] as const;

export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export const MEMORY_CONFIRMATION_STATES = [
  "unconfirmed",
  "user_confirmed",
  "explicit_remember_request",
  "source_verified"
] as const;

export type MemoryConfirmationState = (typeof MEMORY_CONFIRMATION_STATES)[number];

export const MEMORY_SENSITIVITIES = [
  "ordinary",
  "personal",
  "sensitive",
  "secret"
] as const;

export type MemorySensitivity = (typeof MEMORY_SENSITIVITIES)[number];

export const MEMORY_SOURCE_KINDS = [
  "user_explicit",
  "user_remember_request",
  "user_correction",
  "assistant_inference",
  "system_observation",
  "agent_experience",
  "agent_preference",
  "agent_viewpoint"
] as const;

export type MemorySourceKind = (typeof MEMORY_SOURCE_KINDS)[number];

export const MEMORY_SOURCE_TYPES = [
  "dialogue_message",
  "imported_document",
  "public_url",
  "core_event"
] as const;

export type MemorySourceType = (typeof MEMORY_SOURCE_TYPES)[number];

export const MEMORY_SOURCE_VALIDATION_STATES = [
  "unverified",
  "verified",
  "unavailable",
  "rejected"
] as const;

export type MemorySourceValidationState = (typeof MEMORY_SOURCE_VALIDATION_STATES)[number];

export const MEMORY_EVENT_TYPES = [
  "proposed",
  "confirmed",
  "corrected",
  "superseded",
  "retracted",
  "deleted",
  "suppression_released"
] as const;

export type MemoryEventType = (typeof MEMORY_EVENT_TYPES)[number];

export interface MemorySourceInput {
  sourceKind: MemorySourceKind;
  sourceType: MemorySourceType;
  sourceRef: string;
  sourceLocator?: string | null;
  sourceOccurredAt?: string | null;
  sourceCapturedAt: string;
  extractionMethod: string;
}

export interface CreateMemoryInput {
  principalId: string;
  memoryType: MemoryType;
  sensitivity: MemorySensitivity;
  content: string;
  confidence?: number | null;
  importance: number;
  changeReason: string;
  validFrom?: string | null;
  validUntil?: string | null;
  expiresAt?: string | null;
  sources: MemorySourceInput[];
}

export interface MemoryAggregate {
  item: MemoryRecord;
  currentVersion: MemoryVersionRecord | null;
  sources: MemorySourceRecord[];
}

export interface MemoryDeleteResult {
  deleted: boolean;
  tombstoneCount: number;
}

export interface MemoryRecord {
  id: string;
  principalId: string;
  memoryType: MemoryType;
  status: MemoryStatus;
  sensitivity: Exclude<MemorySensitivity, "secret">;
  sensitiveSaveAuthorized: boolean;
  currentVersionId: string | null;
  validFrom: string | null;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  lastVerifiedAt: string | null;
  expiresAt: string | null;
  supersedesMemoryId: string | null;
}

export interface MemoryVersionRecord {
  id: string;
  principalId: string;
  memoryId: string;
  versionNo: number;
  content: string;
  confirmationState: MemoryConfirmationState;
  confidence: number | null;
  importance: number;
  changeReason: string;
  actorType: string;
  actorId: string | null;
  recordedAt: string;
}

export interface MemorySourceRecord extends MemorySourceInput {
  id: string;
  principalId: string;
  memoryId: string;
  validationStatus: MemorySourceValidationState;
}

export interface MemoryEventRecord {
  id: string;
  principalId: string;
  memoryId: string | null;
  eventType: MemoryEventType;
  actorType: string;
  actorId: string | null;
  reasonCode: string;
  metadataJson: string;
  recordedAt: string;
}


export type MemoryAction = "propose" | "remember" | "read" | "search" | "confirm" | "correct" | "retract" | "delete";

export interface MemoryActor {
  principalId: string;
  actorType: "user" | "system";
  actorId: string | null;
}

export interface MemoryAuthorizationPort {
  authorize(principalId: string, action: MemoryAction): MemoryActor | null;
}

export interface CorrectMemoryInput {
  principalId: string;
  memoryId: string;
  content: string;
  confidence?: number | null;
  importance?: number;
  changeReason: string;
  sources: MemorySourceInput[];
}


export interface MemorySearchOptions {
  limit?: number;
  memoryTypes?: MemoryType[];
}

export interface MemorySearchResult {
  memory: MemoryAggregate;
  matchReason: "structured" | "exact" | "substring" | "fts5_trigram";
}
