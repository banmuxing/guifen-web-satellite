export type CoreDeviceScope = "dialogue:read" | "dialogue:write" | "memory:read" | "memory:write";

export interface CoreDevice {
  readonly id: string;
  readonly deviceName: string;
  readonly scopes: readonly CoreDeviceScope[];
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly expiresAt: string;
}

export interface CoreConversation {
  readonly id: string;
  readonly title: string | null;
  readonly status: "active" | "archived";
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CoreDialogueMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly sequenceNo: number;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly status: "accepted" | "completed";
  readonly createdAt: string;
}

export interface CoreDialogueTurn {
  readonly id: string;
  readonly conversationId: string;
  readonly requestId: string;
  readonly status: "accepted" | "processing" | "completed" | "failed" | "indeterminate";
  readonly errorCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
}

export interface CoreDeliveryDisposition {
  readonly id: string;
  readonly turnId: string;
  readonly action: "abandon_delivery";
  readonly reason: string | null;
  readonly createdAt: string;
}

export interface CoreMessageResult {
  readonly turn: CoreDialogueTurn;
  readonly userMessage?: CoreDialogueMessage;
  readonly assistantMessage: CoreDialogueMessage | null;
  readonly deliveryDisposition?: CoreDeliveryDisposition | null;
}

export interface CoreConversationList {
  readonly conversations: readonly CoreConversation[];
}

export interface CoreMessageHistory {
  readonly messages: readonly CoreDialogueMessage[];
}

export interface CorePendingTurn {
  readonly turn: CoreDialogueTurn;
  readonly userMessage: CoreDialogueMessage;
}

export interface CorePendingTurns {
  readonly turns: readonly CorePendingTurn[];
  /** Stable snapshot boundary and continuation cursor are server-owned row sequences. */
  readonly snapshot: number | null;
  readonly nextCursor: number | null;
}

export interface CoreConnectivity {
  readonly service: "guifen-core";
  readonly status: "reachable";
  readonly apiVersion: 1;
}

export interface CoreBackendCapabilities {
  readonly apiVersion: 1;
  readonly backendProtocol: {
    readonly mode: "request-id";
    readonly protocolVersion: 1;
    readonly idempotency: true;
    readonly statusQuery: true;
    readonly eventResume: false;
  };
  readonly statusSemantics: {
    readonly notFound: "unknown";
    readonly indeterminate: "unknown";
    readonly completedIncludesAssistantMessage: true;
  };
}


export class CoreApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly path: string;

  constructor(status: number, code: string, path = "") {
    super(`Core API 请求失败：${code} (HTTP ${status})`);
    this.name = "CoreApiError";
    this.status = status;
    this.code = code;
    this.path = path;
  }
}

export type CoreFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Same-origin Core REST client.
 *
 * Device credentials are held by the browser as an HttpOnly cookie. This client
 * deliberately never reads, stores, logs, or exposes the device token.
 */
export class CoreApiClient {
  private readonly baseUrl: string;
  private readonly fetcher: CoreFetch;

  constructor(baseUrl: string, fetcher: CoreFetch = fetch) {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
      throw new Error("CORE_API_HTTPS_REQUIRED");
    }
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error("CORE_API_BASE_MUST_BE_ORIGIN");
    }
    this.baseUrl = parsed.origin;
    // Native browser fetch requires the global Window as its receiver.
    // Calling it as this.fetcher(...) would otherwise bind `this` to this client.
    this.fetcher = fetcher.bind(globalThis);
  }

  async pair(pairingCode: string, terminalId: string): Promise<{ device: CoreDevice }> {
    return this.request("/core/v1/pair", {
      method: "POST",
      body: JSON.stringify({
        protocolVersion: 1,
        terminalId,
        terminalType: "web",
        platform: "browser",
        capabilities: ["dialogue"],
        pairingCode,
      }),
    });
  }

  async getConnectivity(): Promise<CoreConnectivity> {
    return this.request("/core/v1/connectivity", { method: "GET" });
  }

  async getMe(): Promise<{ device: CoreDevice }> {
    return this.request("/core/v1/me", { method: "GET" });
  }

  async getCapabilities(): Promise<CoreBackendCapabilities> {
    return this.request("/core/v1/capabilities", { method: "GET" });
  }


  async logout(): Promise<void> {
    await this.request<void>("/core/v1/logout", { method: "POST" });
  }

  async listConversations(limit = 50, beforeUpdatedAt?: string): Promise<CoreConversationList> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (beforeUpdatedAt) query.set("beforeUpdatedAt", beforeUpdatedAt);
    return this.request(`/core/v1/conversations?${query.toString()}`, { method: "GET" });
  }

  async renameConversation(conversationId: string, title: string): Promise<{ conversation: CoreConversation }> {
    return this.request(`/core/v1/conversations/${encodeURIComponent(conversationId)}/title`, {
      method: "PATCH", body: JSON.stringify({ title }),
    });
  }

  async createConversation(title?: string | null): Promise<{ conversation: CoreConversation }> {
    return this.request("/core/v1/conversations", {
      method: "POST",
      body: JSON.stringify(title === undefined ? {} : { title }),
    });
  }

  async getMessages(
    conversationId: string,
    limit = 100,
    beforeSequence?: number,
  ): Promise<CoreMessageHistory> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (beforeSequence !== undefined) query.set("beforeSequence", String(beforeSequence));
    return this.request(
      `/core/v1/conversations/${encodeURIComponent(conversationId)}/messages?${query.toString()}`,
      { method: "GET" },
    );
  }

  async sendMessage(
    conversationId: string,
    requestId: string,
    content: string,
  ): Promise<CoreMessageResult> {
    return this.request(
      `/core/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: "POST", body: JSON.stringify({ requestId, content }) },
    );
  }

  async getRequest(requestId: string): Promise<CoreMessageResult> {
    return this.request(`/core/v1/requests/${encodeURIComponent(requestId)}`, { method: "GET" });
  }

  async abandonDelivery(requestId: string, reason: string | null = null): Promise<{ deliveryDisposition: CoreDeliveryDisposition }> {
    return this.request(`/core/v1/requests/${encodeURIComponent(requestId)}/disposition`, {
      method: "POST", body: JSON.stringify({ action: "abandon_delivery", reason })
    });
  }

  async listPendingTurns(
    limit = 100,
    cursor?: { readonly after?: number; readonly snapshot?: number },
  ): Promise<CorePendingTurns> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor?.after !== undefined) query.set("after", String(cursor.after));
    if (cursor?.snapshot !== undefined) query.set("snapshot", String(cursor.snapshot));
    return this.request(`/core/v1/turns?${query.toString()}`, { method: "GET" });
  }

  async getTurn(turnId: string): Promise<{ turn: CoreDialogueTurn }> {
    return this.request(`/core/v1/turns/${encodeURIComponent(turnId)}`, { method: "GET" });
  }

  private async request<T>(
    path: string,
    options: { method: "GET" | "POST" | "PATCH"; body?: string },
  ): Promise<T> {
    const headers = new Headers({ accept: "application/json" });
    if (options.body !== undefined) headers.set("content-type", "application/json");

    let response: Response;
    try {
      response = await this.fetcher(this.baseUrl + path, {
        method: options.method,
        headers,
        ...(options.body !== undefined ? { body: options.body } : {}),
        credentials: "include",
        cache: "no-store",
        redirect: "error",
      });
    } catch (error) {
      // Keep the failure category for diagnostics without exposing browser details,
      // request headers, cookies, or payloads to the UI.
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new CoreApiError(0, "CORE_REQUEST_ABORTED", path);
      }
      if (error instanceof TypeError) {
        throw new CoreApiError(0, "CORE_FETCH_REJECTED", path);
      }
      throw new CoreApiError(0, "CORE_FETCH_FAILED", path);
    }

    if (response.status === 204) return undefined as T;

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new CoreApiError(response.status, "CORE_INVALID_RESPONSE", path);
    }

    if (!response.ok) {
      const code = typeof payload === "object" && payload !== null &&
        "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "CORE_REQUEST_FAILED";
      throw new CoreApiError(response.status, code, path);
    }

    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      throw new CoreApiError(response.status, "CORE_INVALID_RESPONSE", path);
    }
    return payload as T;
  }
}
