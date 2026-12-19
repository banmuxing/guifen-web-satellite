/**
 * Vendor-neutral request and event contracts for correlated backend messaging.
 *
 * These contracts describe protocol v1 only. They do not imply that the current
 * Nestor adapter or any connected backend implements request correlation.
 */

export type BackendRequest =
  | {
      readonly type: "request.submit";
      readonly protocolVersion: 1;
      /** Stable for the logical request, including safe retries. Also the idempotency key. */
      readonly requestId: string;
      readonly kind: "user-message";
      readonly text: string;
      /** Local Core routing identity; not sent as a separate HTTP body field. */
      readonly conversationId?: string;
    }
  | {
      readonly type: "notification.wake";
      readonly protocolVersion: 1;
      readonly notificationId: string;
    };

export interface BackendEventBase {
  readonly protocolVersion: 1;
  /** Unique identity of this individual event, used for duplicate suppression. */
  readonly eventId: string;
  /** Opaque checkpoint in the global ordered event stream; distinct from eventId. It is safe only when every prior stream event has been delivered in order. */
  readonly streamCursor?: string;
}

export type BackendEvent =
  | (BackendEventBase & {
      readonly type: "request.accepted";
      readonly requestId: string;
    })
  | (BackendEventBase & {
      readonly type: "assistant.output.delta";
      readonly requestId: string;
      readonly sequence: number;
      readonly text: string;
    })
  | (BackendEventBase & {
      readonly type: "request.completed";
      readonly requestId: string;
      /** -1 means the request completed without text output. */
      readonly finalSequence: number;
    })
  | (BackendEventBase & {
      readonly type: "request.delivery-abandoned";
      readonly requestId: string;
      readonly action: "abandon_delivery";
      readonly reason: string | null;
      readonly createdAt: string;
    })
  | (BackendEventBase & {
      readonly type: "request.failed";
      readonly requestId: string;
      readonly code: string;
      readonly message: string;
      readonly outcome: "not-executed" | "execution-failed";
      readonly retryable: boolean;
    })
  | (BackendEventBase & {
      readonly type: "notification.accepted";
      readonly notificationId: string;
    })
  | (BackendEventBase & {
      readonly type: "assistant.unsolicited";
      readonly sequence: number;
      readonly text: string;
      readonly causedByNotificationId?: string;
    });

export type BackendCorrelationCapability =
  | {
      readonly mode: "request-id";
      readonly protocolVersion: 1;
      readonly idempotency: true;
      readonly statusQuery: boolean;
      readonly eventResume: boolean;
    }
  | {
      readonly mode: "legacy-uncorrelated";
      readonly reason: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSequence(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function isBackendRequest(value: unknown): value is BackendRequest {
  if (!isRecord(value) || value.protocolVersion !== 1) return false;

  if (value.type === "request.submit") {
    return isNonEmptyString(value.requestId)
      && value.kind === "user-message"
      && isNonEmptyString(value.text)
      && (value.conversationId === undefined || isNonEmptyString(value.conversationId));
  }

  if (value.type === "notification.wake") {
    return isNonEmptyString(value.notificationId);
  }

  return false;
}

export function isBackendEvent(value: unknown): value is BackendEvent {
  if (!isRecord(value) || value.protocolVersion !== 1 || !isNonEmptyString(value.eventId)
    || (value.streamCursor !== undefined && !isNonEmptyString(value.streamCursor))) {
    return false;
  }

  switch (value.type) {
    case "request.accepted":
      return isNonEmptyString(value.requestId);

    case "assistant.output.delta":
      return isNonEmptyString(value.requestId)
        && isSequence(value.sequence)
        && typeof value.text === "string";

    case "request.completed":
      return isNonEmptyString(value.requestId)
        && Number.isSafeInteger(value.finalSequence)
        && (value.finalSequence as number) >= -1;

    case "request.delivery-abandoned":
      return isNonEmptyString(value.requestId)
        && value.action === "abandon_delivery"
        && (value.reason === null || typeof value.reason === "string")
        && isNonEmptyString(value.createdAt);

    case "request.failed":
      return isNonEmptyString(value.requestId)
        && isNonEmptyString(value.code)
        && typeof value.message === "string"
        && (value.outcome === "not-executed" || value.outcome === "execution-failed")
        && typeof value.retryable === "boolean";

    case "notification.accepted":
      return isNonEmptyString(value.notificationId);

    case "assistant.unsolicited":
      return !("requestId" in value)
        && isSequence(value.sequence)
        && typeof value.text === "string"
        && (value.causedByNotificationId === undefined
          || isNonEmptyString(value.causedByNotificationId));

    default:
      return false;
  }
}

export function isRequestIdCorrelation(
  capability: BackendCorrelationCapability,
): capability is Extract<BackendCorrelationCapability, { mode: "request-id" }> {
  return capability.mode === "request-id"
    && capability.protocolVersion === 1
    && capability.idempotency === true;
}
