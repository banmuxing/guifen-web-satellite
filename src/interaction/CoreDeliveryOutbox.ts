import type { DeliveryMessage } from "./SpeechTurnContracts.ts";

export interface CoreDeliveryOutboxLoadResult {
  readonly status: "ok" | "invalid";
  readonly messages: readonly DeliveryMessage[];
}

export interface CoreDeliveryOutboxStore {
  /** Bind the journal to the authenticated Core device, not merely the local browser terminal ID. */
  bindOwner(coreDeviceId: string): void;
  load(): CoreDeliveryOutboxLoadResult;
  /** Must complete synchronously before a message is allowed onto the network. */
  save(messages: readonly DeliveryMessage[]): void;
}

export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const MAX_RECORDS = 132;
const MAX_TEXT_LENGTH = 16_000;
const MAX_SERIALIZED_LENGTH = 2_000_000;
const STATES = new Set(["queued", "sending", "waiting-reply", "completed", "failed", "uncertain", "abandoned", "skipped"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validMessage(value: unknown): value is DeliveryMessage {
  if (!isRecord(value)) return false;
  if (typeof value.messageId !== "string" || !value.messageId.trim() || value.messageId.length > 128) return false;
  if (typeof value.requestId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.requestId)) return false;
  if (value.source !== "user-text" && value.source !== "user-speech") return false;
  if (typeof value.text !== "string" || !value.text.trim() || value.text.length > MAX_TEXT_LENGTH) return false;
  if (typeof value.state !== "string" || !STATES.has(value.state)) return false;
  if (typeof value.createdAt !== "number" || !Number.isFinite(value.createdAt)) return false;
  for (const key of ["conversationId", "turnId"] as const) {
    if (value[key] !== undefined && (typeof value[key] !== "string" || !value[key].trim() || value[key].length > 128)) return false;
  }
  for (const key of ["attemptedAt", "locallyAcceptedAt", "completedAt"] as const) {
    if (value[key] !== undefined && (typeof value[key] !== "number" || !Number.isFinite(value[key]))) return false;
  }
  if (value.failure !== undefined && value.failure !== null) {
    if (!isRecord(value.failure) || typeof value.failure.code !== "string" || value.failure.code.length > 128
      || typeof value.failure.message !== "string" || value.failure.message.length > 1000) return false;
  }
  return true;
}

/**
 * Small, synchronous, origin-scoped write-ahead journal for Core text delivery.
 * It stores no credentials, audio, or authentication tokens. A unique key per
 * paired terminal prevents two browser devices from sharing a delivery queue.
 */
export class BrowserCoreDeliveryOutbox implements CoreDeliveryOutboxStore {
  private coreDeviceId: string | null = null;
  private readonly storage: OutboxStorage;

  constructor(storage: OutboxStorage, deviceId: string) {
    this.storage = storage;
    if (typeof deviceId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(deviceId)) {
      throw new Error("CORE_OUTBOX_DEVICE_ID_INVALID");
    }
    this.terminalId = deviceId;
  }

  private readonly terminalId: string;

  bindOwner(coreDeviceId: string): void {
    if (typeof coreDeviceId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(coreDeviceId)) {
      throw new Error("CORE_OUTBOX_OWNER_ID_INVALID");
    }
    if (this.coreDeviceId && this.coreDeviceId !== coreDeviceId) {
      throw new Error("CORE_OUTBOX_OWNER_CHANGED");
    }
    this.coreDeviceId = coreDeviceId;
  }

  private get key(): string {
    if (!this.coreDeviceId) throw new Error("CORE_OUTBOX_OWNER_NOT_BOUND");
    return "guifen-core-outbox:v1:" + encodeURIComponent(this.terminalId)
      + ":" + encodeURIComponent(this.coreDeviceId);
  }

  load(): CoreDeliveryOutboxLoadResult {
    const raw = this.storage.getItem(this.key);
    if (raw === null) return { status: "ok", messages: [] };
    if (raw.length > MAX_SERIALIZED_LENGTH) return { status: "invalid", messages: [] };
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return { status: "invalid", messages: [] }; }
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.messages)
      || parsed.messages.length > MAX_RECORDS || !parsed.messages.every(validMessage)) {
      return { status: "invalid", messages: [] };
    }
    const ids = new Set<string>();
    const requestIds = new Set<string>();
    const restored: DeliveryMessage[] = [];
    for (const message of parsed.messages) {
      if (ids.has(message.messageId) || requestIds.has(message.requestId!)) {
        return { status: "invalid", messages: [] };
      }
      ids.add(message.messageId);
      requestIds.add(message.requestId!);
      if (message.state === "sending" || message.state === "waiting-reply") {
        restored.push(Object.freeze({
          ...message,
          state: "uncertain" as const,
          failure: {
            code: "delivery.outbox-recovery",
            message: "页面关闭前请求已进入提交阶段；正在查询原 requestId，绝不自动重新提交。",
          },
        }));
      } else {
        restored.push(Object.freeze({ ...message }));
      }
    }
    return { status: "ok", messages: Object.freeze(restored) };
  }

  save(messages: readonly DeliveryMessage[]): void {
    if (messages.length > MAX_RECORDS || !messages.every(validMessage)) {
      throw new Error("CORE_OUTBOX_RECORD_INVALID");
    }
    const ids = new Set<string>();
    const requestIds = new Set<string>();
    for (const message of messages) {
      if (ids.has(message.messageId) || requestIds.has(message.requestId!)) {
        throw new Error("CORE_OUTBOX_DUPLICATE_ID");
      }
      ids.add(message.messageId);
      requestIds.add(message.requestId!);
    }
    const serialized = JSON.stringify({ version: 1, messages });
    if (serialized.length > MAX_SERIALIZED_LENGTH) throw new Error("CORE_OUTBOX_SIZE_LIMIT");
    this.storage.setItem(this.key, serialized);
  }
}

/** Defers access to window.localStorage until the manager has authenticated with Core. */
export function createBrowserCoreDeliveryOutbox(terminalId: string): CoreDeliveryOutboxStore {
  const lazyStorage: OutboxStorage = {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  };
  return new BrowserCoreDeliveryOutbox(lazyStorage, terminalId);
}
