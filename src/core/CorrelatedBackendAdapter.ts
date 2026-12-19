import type {
  BackendCorrelationCapability,
  BackendEvent,
  BackendRequest,
} from "./BackendProtocol.ts";

/** Transport surface consumed by the strict request-delivery manager. */
export interface CorrelatedBackendTransport {
  /** Must come from an actual backend protocol handshake/configuration, never a guess. */
  readonly capability: BackendCorrelationCapability;
  /** true means accepted by the local transport only; remote acceptance is an event. */
  submit(request: Extract<BackendRequest, { type: "request.submit" }>): boolean;
  /**
   * Query authoritative request status or resume the ordered global event stream.
   * Event-resume results may contain multiple requestIds; preserve their original
   * order and identities. The delivery manager isolates unrelated requests while
   * still advancing the global recovery cursor.
   */
  recoverRequest(requestId: string, afterStreamCursor: string | null): Promise<readonly BackendEvent[]>;
  /** Explicit user-authorized disposition; it never cancels the remote execution. */
  abandonDelivery?(requestId: string, reason: string | null): Promise<BackendEvent>;
}

export interface CorrelatedConversationHistoryMessage {
  /** Stable Core message identity; used to upsert history instead of duplicating it. */
  readonly id?: string;
  readonly conversationId?: string;
  readonly turnId?: string;
  readonly sequenceNo: number;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly createdAt: string;
}

export interface CorrelatedPendingRequest {
  readonly requestId: string;
  readonly conversationId?: string;
  readonly turnId?: string;
  readonly sequenceNo?: number;
  readonly text: string;
  readonly status: "accepted" | "processing" | "indeterminate";
}

export interface CorrelatedBackendAdapterCallbacks {
  /** Bounded persisted conversation history loaded once for a new page session. */
  onHistory?(messages: readonly CorrelatedConversationHistoryMessage[]): void;
  /** Pending server-owned requests discovered during session initialization. */
  onPendingRequests?(requests: readonly CorrelatedPendingRequest[]): void;
  /** Authenticated Core device identity; used to isolate the local Outbox across principals/pairings. */
  onDeviceIdentity?(coreDeviceId: string): void;
  /**
   * Unknown is intentional: the manager validates every event at the trust boundary.
   * Forward all events from the same global stream in source order, including
   * unrelated requestIds; never skip an event and then advance a later cursor.
   */
  onEvent(event: unknown): void;
  onConnectionChange(connected: boolean): void;
  onError(error: unknown): void;
}

/**
 * Separate adapter contract for backends that genuinely support request correlation.
 * Legacy BackendAdapter remains unchanged and cannot satisfy this contract by
 * wrapping plain text callbacks.
 */
export interface CorrelatedBackendAdapter extends CorrelatedBackendTransport {
  connect(signal: AbortSignal, callbacks: CorrelatedBackendAdapterCallbacks): void;
  /** Optional transport cleanup for adapters that own resources beyond AbortSignal. */
  dispose?(): void;
  /** Wake notifications use a separate channel and never occupy a user-request slot. */
  notifyWake(notificationId: string): boolean;
}
