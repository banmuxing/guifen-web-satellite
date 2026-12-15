export interface CoreDevice {
  readonly id: string;
  readonly deviceName: string;
  readonly scopes: readonly ("dialogue:read" | "dialogue:write" | "memory:read" | "memory:write")[];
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

export interface CoreMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly sequenceNo: number;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly status: "accepted" | "completed";
  readonly createdAt: string;
}

export interface CoreTurn {
  readonly id: string;
  readonly conversationId: string;
  readonly requestId: string;
  readonly status: "accepted" | "processing" | "completed" | "failed" | "indeterminate";
  readonly errorCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
}

export interface CoreRequestStatus {
  readonly turn: CoreTurn;
  readonly assistantMessage: CoreMessage | null;
}

export interface CoreSendMessageResponse extends CoreRequestStatus {}

export type CoreMemoryType = "personal_fact" | "preference" | "relationship" | "commitment" | "project";
export type CoreMemorySensitivity = "ordinary" | "personal";
export type CoreMemoryStatus = "proposed" | "active" | "superseded" | "retracted";

export interface CoreMemoryItem {
  readonly id: string;
  readonly principalId: string;
  readonly memoryType: CoreMemoryType;
  readonly status: CoreMemoryStatus;
  readonly sensitivity: CoreMemorySensitivity | "sensitive";
  readonly currentVersionId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastVerifiedAt: string | null;
  readonly expiresAt: string | null;
}

export interface CoreMemoryVersion {
  readonly id: string;
  readonly versionNo: number;
  readonly content: string;
  readonly confirmationState: "unconfirmed" | "user_confirmed" | "explicit_remember_request" | "source_verified";
  readonly confidence: number | null;
  readonly importance: number;
  readonly changeReason: string;
  readonly recordedAt: string;
}

export interface CoreMemorySource {
  readonly id: string;
  readonly sourceKind: string;
  readonly sourceType: string;
  readonly sourceRef: string;
  readonly sourceCapturedAt: string;
  readonly extractionMethod: string;
  readonly validationStatus: "unverified" | "verified" | "unavailable" | "rejected";
}

export interface CoreMemory {
  readonly item: CoreMemoryItem;
  readonly currentVersion: CoreMemoryVersion | null;
  readonly sources: readonly CoreMemorySource[];
}

export interface CoreMemorySearchResult {
  readonly matchReason: "structured" | "exact" | "substring" | "fts5_trigram";
  readonly memory: CoreMemory;
}

export interface CoreRememberMemoryInput {
  readonly memoryType: CoreMemoryType;
  readonly sensitivity: CoreMemorySensitivity;
  readonly content: string;
  readonly importance?: number;
  readonly sourceMessageId: string;
}

export interface CoreCorrectMemoryInput {
  readonly content: string;
  readonly importance?: number;
  readonly sourceMessageId: string;
}

export interface CoreMemoryDeleteResult {
  readonly deleted: boolean;
  readonly tombstoneCount: number;
}


export class CoreApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message = code) {
    super(message);
    this.name = "CoreApiError";
    this.status = status;
    this.code = code;
  }
}

type FetchLike = typeof fetch;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function parseResponse(response: Response): Promise<Record<string, unknown>> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new CoreApiError(response.status, "CORE_INVALID_RESPONSE", "Core API 返回了非 JSON 响应");
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!isRecord(payload)) {
    throw new CoreApiError(response.status, "CORE_INVALID_RESPONSE", "Core API 响应格式无效");
  }
  return payload;
}

export class CoreApiClient {
  private readonly fetchImpl: FetchLike;
  private readonly basePath: string;

  constructor(fetchImpl: FetchLike = fetch, basePath = "/core/v1") {
    this.fetchImpl = fetchImpl;
    this.basePath = basePath;
  }

  private async request(path: string, init: RequestInit = {}): Promise<{ response: Response; body: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.basePath + path, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...init.headers
        }
      });
    } catch {
      throw new CoreApiError(0, "CORE_NETWORK_UNAVAILABLE", "无法连接桂芬儿 Core");
    }
    if (response.status === 204) return { response, body: {} };
    const body = await parseResponse(response);
    if (!response.ok) {
      const code = typeof body.error === "string" ? body.error : "CORE_REQUEST_FAILED";
      throw new CoreApiError(response.status, code);
    }
    return { response, body };
  }

  async me(signal?: AbortSignal): Promise<CoreDevice> {
    const { body } = await this.request("/me", { method: "GET", signal });
    if (!isRecord(body.device)) throw new CoreApiError(502, "CORE_INVALID_DEVICE_RESPONSE");
    return body.device as unknown as CoreDevice;
  }

  async pair(pairingCode: string, terminalId: string): Promise<CoreDevice> {
    const { body } = await this.request("/pair", {
      method: "POST",
      body: JSON.stringify({
        protocolVersion: 1,
        terminalId,
        terminalType: "web",
        platform: "browser",
        capabilities: ["dialogue"],
        pairingCode
      })
    });
    if (!isRecord(body.device)) throw new CoreApiError(502, "CORE_INVALID_PAIR_RESPONSE");
    return body.device as unknown as CoreDevice;
  }

  async logout(): Promise<void> {
    await this.request("/logout", { method: "POST", body: "{}" });
  }

  async listConversations(limit = 50): Promise<readonly CoreConversation[]> {
    const { body } = await this.request("/conversations?limit=" + encodeURIComponent(String(limit)));
    if (!Array.isArray(body.conversations)) throw new CoreApiError(502, "CORE_INVALID_CONVERSATIONS_RESPONSE");
    return body.conversations as CoreConversation[];
  }

  async createConversation(title: string | null = null): Promise<CoreConversation> {
    const { body } = await this.request("/conversations", {
      method: "POST",
      body: JSON.stringify({ title })
    });
    if (!isRecord(body.conversation)) throw new CoreApiError(502, "CORE_INVALID_CONVERSATION_RESPONSE");
    return body.conversation as unknown as CoreConversation;
  }

  async listPendingTurns(limit = 100): Promise<readonly CoreTurn[]> {
    const { body } = await this.request("/turns?limit=" + encodeURIComponent(String(limit)));
    if (!Array.isArray(body.turns)) throw new CoreApiError(502, "CORE_INVALID_PENDING_TURNS_RESPONSE");
    return body.turns as CoreTurn[];
  }

  async getMessages(conversationId: string, limit = 200): Promise<readonly CoreMessage[]> {
    const { body } = await this.request(
      "/conversations/" + encodeURIComponent(conversationId) + "/messages?limit=" + encodeURIComponent(String(limit))
    );
    if (!Array.isArray(body.messages)) throw new CoreApiError(502, "CORE_INVALID_MESSAGES_RESPONSE");
    return body.messages as CoreMessage[];
  }

  async sendMessage(
    conversationId: string,
    requestId: string,
    content: string,
    signal?: AbortSignal
  ): Promise<CoreSendMessageResponse> {
    const { body } = await this.request(
      "/conversations/" + encodeURIComponent(conversationId) + "/messages",
      {
        method: "POST",
        body: JSON.stringify({ requestId, content }),
        signal
      }
    );
    if (!isRecord(body.turn)) throw new CoreApiError(502, "CORE_INVALID_TURN_RESPONSE");
    return {
      turn: body.turn as unknown as CoreTurn,
      assistantMessage: isRecord(body.assistantMessage)
        ? body.assistantMessage as unknown as CoreMessage
        : null
    };
  }

  async getRequestStatus(requestId: string, signal?: AbortSignal): Promise<CoreRequestStatus> {
    const { body } = await this.request("/requests/" + encodeURIComponent(requestId), { signal });
    if (!isRecord(body.turn)) throw new CoreApiError(502, "CORE_INVALID_TURN_RESPONSE");
    return {
      turn: body.turn as unknown as CoreTurn,
      assistantMessage: isRecord(body.assistantMessage)
        ? body.assistantMessage as unknown as CoreMessage
        : null
    };
  }

  async listMemories(limit = 50): Promise<readonly CoreMemory[]> {
    const { body } = await this.request("/memories?limit=" + encodeURIComponent(String(limit)));
    if (!Array.isArray(body.memories)) throw new CoreApiError(502, "CORE_INVALID_MEMORIES_RESPONSE");
    return body.memories as CoreMemory[];
  }

  async getMemory(memoryId: string): Promise<CoreMemory> {
    const { body } = await this.request("/memories/" + encodeURIComponent(memoryId));
    if (!isRecord(body.memory)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_RESPONSE");
    return body.memory as unknown as CoreMemory;
  }

  async searchMemories(query: string, limit = 10): Promise<readonly CoreMemorySearchResult[]> {
    const { body } = await this.request(
      "/memories/search?q=" + encodeURIComponent(query) + "&limit=" + encodeURIComponent(String(limit))
    );
    if (!Array.isArray(body.results)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_SEARCH_RESPONSE");
    return body.results as CoreMemorySearchResult[];
  }

  async rememberMemory(input: CoreRememberMemoryInput): Promise<CoreMemory> {
    const { body } = await this.request("/memories", {
      method: "POST",
      body: JSON.stringify(input)
    });
    if (!isRecord(body.memory)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_RESPONSE");
    return body.memory as unknown as CoreMemory;
  }

  async confirmMemory(memoryId: string): Promise<CoreMemory> {
    const { body } = await this.request("/memories/" + encodeURIComponent(memoryId) + "/confirm", {
      method: "POST",
      body: "{}"
    });
    if (!isRecord(body.memory)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_RESPONSE");
    return body.memory as unknown as CoreMemory;
  }

  async correctMemory(memoryId: string, input: CoreCorrectMemoryInput): Promise<CoreMemory> {
    const { body } = await this.request("/memories/" + encodeURIComponent(memoryId), {
      method: "PATCH",
      body: JSON.stringify(input)
    });
    if (!isRecord(body.memory)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_RESPONSE");
    return body.memory as unknown as CoreMemory;
  }

  async retractMemory(memoryId: string): Promise<CoreMemoryItem> {
    const { body } = await this.request("/memories/" + encodeURIComponent(memoryId) + "/retract", {
      method: "POST",
      body: "{}"
    });
    if (!isRecord(body.memory)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_RESPONSE");
    return body.memory as unknown as CoreMemoryItem;
  }

  async deleteMemory(memoryId: string): Promise<CoreMemoryDeleteResult> {
    const { body } = await this.request("/memories/" + encodeURIComponent(memoryId), {
      method: "DELETE"
    });
    if (!isRecord(body.result)) throw new CoreApiError(502, "CORE_INVALID_MEMORY_DELETE_RESPONSE");
    return body.result as unknown as CoreMemoryDeleteResult;
  }
}
