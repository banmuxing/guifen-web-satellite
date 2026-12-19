import type { BackendEvent } from "./BackendProtocol.ts";

export type TrackedBackendRequestStatus =
  | "submitted"
  | "accepted"
  | "awaiting-output"
  | "completed"
  | "failed"
  | "abandoned";

export interface TrackedBackendRequest {
  readonly requestId: string;
  readonly status: TrackedBackendRequestStatus;
  readonly outputs: readonly { readonly sequence: number; readonly text: string }[];
  readonly finalSequence: number | null;
  readonly failure: null | {
    readonly code: string;
    readonly message: string;
    readonly outcome: "not-executed" | "execution-failed";
    readonly retryable: boolean;
  };
}

export interface BackendRequestTrackerFault {
  readonly code: string;
  readonly message: string;
  readonly requestId?: string;
}

export interface BackendRequestTrackerOptions {
  /** Maximum number of requests retained at once. Terminal requests require explicit release. */
  readonly maxTrackedRequests: number;
  /** Bounded global event-ID deduplication window. */
  readonly maxSeenEventIds: number;
  readonly onRequestUpdate: (request: TrackedBackendRequest) => void;
  readonly onUnsolicited: (event: Extract<BackendEvent, { type: "assistant.unsolicited" }>) => void;
  readonly onNotificationAccepted: (notificationId: string) => void;
  readonly onProtocolFault: (fault: BackendRequestTrackerFault) => void;
}

export type BackendEventHandlingResult =
  | "applied"
  | "duplicate"
  | "unknown-request"
  | "terminal-request"
  | "invalid"
  | "capacity";

interface MutableRequest {
  readonly requestId: string;
  status: TrackedBackendRequestStatus;
  readonly outputs: Map<number, string>;
  finalSequence: number | null;
  failure: TrackedBackendRequest["failure"];
}

function isValidLimit(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/**
 * Stateful, vendor-neutral event correlator.
 *
 * It deliberately does not schedule recovery, retry requests, or infer completion
 * from transport callbacks. The caller owns request submission and recovery policy.
 */
export class BackendRequestTracker {
  private readonly requests = new Map<string, MutableRequest>();
  private readonly seenEventIds = new Set<string>();
  private readonly eventIdOrder: string[] = [];
  private lastSeenStreamCursor: string | null = null;
  private disposed = false;
  private readonly options: BackendRequestTrackerOptions;

  constructor(options: BackendRequestTrackerOptions) {
    this.options = options;
    if (!isValidLimit(options.maxTrackedRequests) || !isValidLimit(options.maxSeenEventIds)) {
      throw new Error("BackendRequestTracker limits must be positive integers");
    }
  }

  registerRequest(requestId: string): boolean {
    if (this.disposed || typeof requestId !== "string" || requestId.trim().length === 0) return false;
    if (this.requests.has(requestId) || this.requests.size >= this.options.maxTrackedRequests) return false;

    this.requests.set(requestId, {
      requestId,
      status: "submitted",
      outputs: new Map(),
      finalSequence: null,
      failure: null,
    });
    this.emit(this.requests.get(requestId)!);
    return true;
  }

  handleEvent(event: BackendEvent): BackendEventHandlingResult {
    if (this.disposed) return "invalid";

    if (event.type === "assistant.unsolicited") {
      if (this.isDuplicate(event.eventId)) return "duplicate";
      this.rememberEvent(event.eventId, event.streamCursor);
      this.options.onUnsolicited(event);
      return "applied";
    }

    if (event.type === "notification.accepted") {
      if (this.isDuplicate(event.eventId)) return "duplicate";
      this.rememberEvent(event.eventId, event.streamCursor);
      this.options.onNotificationAccepted(event.notificationId);
      return "applied";
    }

    // The cursor belongs to the global ordered event stream, not to one request.
    // Remember unrelated request events too, so recovery does not replay the same
    // foreign events forever while leaving the active request untouched.
    if (this.isDuplicate(event.eventId)) return "duplicate";
    const request = this.requests.get(event.requestId);
    if (!request) {
      this.rememberEvent(event.eventId, event.streamCursor);
      return "unknown-request";
    }
    if (request.status === "completed" || request.status === "failed" || request.status === "abandoned") {
      this.rememberEvent(event.eventId, event.streamCursor);
      return "terminal-request";
    }

    switch (event.type) {
      case "request.accepted": {
        this.rememberEvent(event.eventId, event.streamCursor);
        if (request.status === "submitted") request.status = "accepted";
        this.emit(request);
        return "applied";
      }

      case "assistant.output.delta": {
        if (request.finalSequence !== null && event.sequence > request.finalSequence) {
          this.fault("output-after-final", "Output sequence exceeds the declared finalSequence", request.requestId);
          this.rememberEvent(event.eventId, event.streamCursor);
          return "invalid";
        }
        const existing = request.outputs.get(event.sequence);
        if (existing !== undefined) {
          this.fault("duplicate-output-sequence", "Different events claimed the same output sequence", request.requestId);
          this.rememberEvent(event.eventId, event.streamCursor);
          return "invalid";
        }
        this.rememberEvent(event.eventId, event.streamCursor);
        request.outputs.set(event.sequence, event.text);
        const completed = this.tryComplete(request);
        if (!completed) this.emit(request);
        return "applied";
      }

      case "request.completed": {
        if (request.finalSequence !== null && request.finalSequence !== event.finalSequence) {
          this.fault("conflicting-completion", "Request received conflicting finalSequence values", request.requestId);
          this.rememberEvent(event.eventId, event.streamCursor);
          return "invalid";
        }
        for (const sequence of request.outputs.keys()) {
          if (sequence > event.finalSequence) {
            this.fault("completion-before-output-boundary", "Existing output exceeds the declared finalSequence", request.requestId);
            this.rememberEvent(event.eventId, event.streamCursor);
            return "invalid";
          }
        }
        this.rememberEvent(event.eventId, event.streamCursor);
        request.finalSequence = event.finalSequence;
        const completed = this.tryComplete(request);
        if (!completed) {
          request.status = "awaiting-output";
          this.emit(request);
        }
        return "applied";
      }

      case "request.delivery-abandoned": {
        this.rememberEvent(event.eventId, event.streamCursor);
        request.status = "abandoned";
        request.failure = null;
        this.emit(request);
        return "applied";
      }

      case "request.failed": {
        if (request.finalSequence !== null) {
          this.fault("conflicting-terminal-event", "Request failed after a completion boundary was declared", request.requestId);
          this.rememberEvent(event.eventId, event.streamCursor);
          return "invalid";
        }
        this.rememberEvent(event.eventId, event.streamCursor);
        request.status = "failed";
        request.failure = {
          code: event.code,
          message: event.message,
          outcome: event.outcome,
          retryable: event.retryable,
        };
        this.emit(request);
        return "applied";
      }

    }
  }

  getRequest(requestId: string): TrackedBackendRequest | null {
    const request = this.requests.get(requestId);
    return request ? this.snapshot(request) : null;
  }

  /** Last backend-defined ordered stream cursor; eventId remains only a deduplication identity. */
  getLastSeenStreamCursor(): string | null {
    return this.lastSeenStreamCursor;
  }

  /** Discard a request only when the local transport explicitly rejected it before remote acceptance. */
  discardUnsubmittedRequest(requestId: string): boolean {
    const request = this.requests.get(requestId);
    if (!request || request.status !== "submitted" || request.outputs.size > 0 || request.finalSequence !== null) return false;
    this.requests.delete(requestId);
    return true;
  }

  /** Release only a terminal record; request IDs must never be reused. */
  releaseRequest(requestId: string): boolean {
    const request = this.requests.get(requestId);
    if (!request || (request.status !== "completed" && request.status !== "failed" && request.status !== "abandoned")) return false;
    this.requests.delete(requestId);
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.requests.clear();
    this.seenEventIds.clear();
    this.eventIdOrder.length = 0;
    this.lastSeenStreamCursor = null;
  }

  private tryComplete(request: MutableRequest): boolean {
    if (request.finalSequence === null) return false;
    if (request.outputs.size !== request.finalSequence + 1) return false;
    let expectedSequence = 0;
    for (const sequence of [...request.outputs.keys()].sort((left, right) => left - right)) {
      if (sequence !== expectedSequence) return false;
      expectedSequence += 1;
    }
    request.status = "completed";
    request.failure = null;
    this.emit(request);
    return true;
  }

  private snapshot(request: MutableRequest): TrackedBackendRequest {
    const outputs = [...request.outputs.entries()]
      .sort(([left], [right]) => left - right)
      .map(([sequence, text]) => Object.freeze({ sequence, text }));
    return Object.freeze({
      requestId: request.requestId,
      status: request.status,
      outputs: Object.freeze(outputs),
      finalSequence: request.finalSequence,
      failure: request.failure ? Object.freeze({ ...request.failure }) : null,
    });
  }

  private emit(request: MutableRequest): void {
    this.options.onRequestUpdate(this.snapshot(request));
  }

  private fault(code: string, message: string, requestId?: string): void {
    this.options.onProtocolFault({ code, message, ...(requestId ? { requestId } : {}) });
  }

  private isDuplicate(eventId: string): boolean {
    return this.seenEventIds.has(eventId);
  }

  private rememberEvent(eventId: string, streamCursor?: string): void {
    if (streamCursor) this.lastSeenStreamCursor = streamCursor;
    this.seenEventIds.add(eventId);
    this.eventIdOrder.push(eventId);
    while (this.eventIdOrder.length > this.options.maxSeenEventIds) {
      const oldest = this.eventIdOrder.shift();
      if (oldest !== undefined) this.seenEventIds.delete(oldest);
    }
  }
}
