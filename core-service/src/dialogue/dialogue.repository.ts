import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import type {
  AcceptUserTurnResult,
  ConversationRecord,
  ConversationStatus,
  DialogueMessageRecord,
  DialogueMessageRole,
  DialogueMessageStatus,
  DialogueTurnRecord,
  DialogueTurnStatus,
  DialogueDeliveryDispositionRecord
} from "./dialogue.types.js";

const MAX_MESSAGE_LENGTH = 32_000;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
function deriveConversationTitle(content: string): string {
  if (/(?:密码|口令|令牌|token|secret|api[_ -]?key|私钥|password|authorization|bearer)/iu.test(content)) return "安全与凭据";
  const value = content.replace(/^\s*(?:请帮我|请问|请|麻烦|帮我|我想|我需要|能否|能不能)\s*/u, "")
    .replace(/[\r\n\t]+/gu, " ").replace(/\s{2,}/gu, " ")
    .replace(/[。！？!?；;，,、]+$/u, "").trim();
  return Array.from(value).slice(0, 32).join("").trim() || "新聊天";
}

interface ConversationRow {
  id: string; principal_id: string; title: string | null; status: ConversationStatus;
  next_sequence: number; created_at: string; updated_at: string;
}
interface TurnRow {
  id: string; principal_id: string; conversation_id: string; request_id: string;
  request_fingerprint: string; status: DialogueTurnStatus; user_message_id: string | null;
  assistant_message_id: string | null; error_code: string | null; created_at: string;
  updated_at: string; completed_at: string | null;
}
interface MessageRow {
  id: string; conversation_id: string; turn_id: string; sequence_no: number;
  role: DialogueMessageRole; content: string; status: DialogueMessageStatus; created_at: string;
}
interface DispositionRow {
  id: string; principal_id: string; turn_id: string; action: "abandon_delivery";
  reason: string | null; actor_device_id: string; created_at: string;
}

function mapConversation(row: ConversationRow | undefined): ConversationRecord | null {
  return row ? {
    id: row.id, principalId: row.principal_id, title: row.title, status: row.status,
    nextSequence: row.next_sequence, createdAt: row.created_at, updatedAt: row.updated_at
  } : null;
}
function mapTurn(row: TurnRow | undefined): DialogueTurnRecord | null {
  return row ? {
    id: row.id, principalId: row.principal_id, conversationId: row.conversation_id,
    requestId: row.request_id, requestFingerprint: row.request_fingerprint, status: row.status,
    userMessageId: row.user_message_id, assistantMessageId: row.assistant_message_id,
    errorCode: row.error_code, createdAt: row.created_at, updatedAt: row.updated_at,
    completedAt: row.completed_at
  } : null;
}
function mapMessage(row: MessageRow | undefined): DialogueMessageRecord | null {
  return row ? {
    id: row.id, conversationId: row.conversation_id, turnId: row.turn_id,
    sequenceNo: row.sequence_no, role: row.role, content: row.content,
    status: row.status, createdAt: row.created_at
  } : null;
}
function mapDisposition(row: DispositionRow | undefined): DialogueDeliveryDispositionRecord | null {
  return row ? { id: row.id, principalId: row.principal_id, turnId: row.turn_id,
    action: row.action, reason: row.reason, actorDeviceId: row.actor_device_id, createdAt: row.created_at } : null;
}

function fingerprint(content: string): string {
  return createHash("sha256").update(JSON.stringify({ content }), "utf8").digest("hex");
}

export class DialogueRepository {
  constructor(private readonly database: CoreDatabase) {}

  createPrincipal(principalId: string): void {
    if (!principalId.trim() || principalId.length > 128) throw new Error("DIALOGUE_INVALID_PRINCIPAL_ID");
    this.database.prepare(
      "INSERT INTO principals (id, created_at) VALUES (?, ?)"
    ).run(principalId, new Date().toISOString());
  }

  createConversation(principalId: string, title: string | null = null, requestedId: string = randomUUID()): ConversationRecord {
    const now = new Date().toISOString();
    const create = this.database.transaction(() => {
      const existing = this.database.prepare(
        "SELECT * FROM conversations WHERE id = ?"
      ).get(requestedId) as ConversationRow | undefined;
      if (existing) {
        if (existing.principal_id !== principalId) throw new Error("DIALOGUE_CONVERSATION_ID_CONFLICT");
        return mapConversation(existing);
      }
      this.database.prepare(
        "INSERT INTO conversations (id, principal_id, title, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)"
      ).run(requestedId, principalId, title, now, now);
      return this.getConversation(principalId, requestedId);
    });
    const result = create.immediate();
    if (!result) throw new Error("DIALOGUE_CONVERSATION_CREATE_FAILED");
    return result;
  }

  renameConversation(principalId: string, conversationId: string, title: string): ConversationRecord {
    const normalized = title.trim();
    if (!normalized || Array.from(normalized).length > 80) throw new Error("DIALOGUE_INVALID_CONVERSATION_TITLE");
    const run = this.database.transaction(() => {
      if (!this.getConversation(principalId, conversationId)) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
      this.database.prepare("UPDATE conversations SET title = ?, title_locked = 1, updated_at = ? WHERE id = ? AND principal_id = ?")
        .run(normalized, new Date().toISOString(), conversationId, principalId);
      return this.getConversation(principalId, conversationId);
    });
    const result = run();
    if (!result) throw new Error("DIALOGUE_CONVERSATION_RENAME_FAILED");
    return result;
  }

  getConversation(principalId: string, conversationId: string): ConversationRecord | null {
    const row = this.database.prepare(
      "SELECT * FROM conversations WHERE principal_id = ? AND id = ?"
    ).get(principalId, conversationId) as ConversationRow | undefined;
    return mapConversation(row);
  }

  listConversations(principalId: string, limit = 50, beforeUpdatedAt?: string): ConversationRecord[] {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 100));
    const rows = beforeUpdatedAt
      ? this.database.prepare(
          "SELECT * FROM conversations WHERE principal_id = ? AND updated_at < ? ORDER BY updated_at DESC, id DESC LIMIT ?"
        ).all(principalId, beforeUpdatedAt, safeLimit) as ConversationRow[]
      : this.database.prepare(
          "SELECT * FROM conversations WHERE principal_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?"
        ).all(principalId, safeLimit) as ConversationRow[];
    return rows.map((row) => mapConversation(row)!);
  }

  acceptUserTurn(principalId: string, conversationId: string, requestId: string, rawContent: string): AcceptUserTurnResult {
    const content = rawContent.trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw new Error("DIALOGUE_INVALID_REQUEST_ID");
    if (!content || content.length > MAX_MESSAGE_LENGTH) throw new Error("DIALOGUE_INVALID_MESSAGE_CONTENT");
    const requestFingerprint = fingerprint(content);

    const accept = this.database.transaction((): AcceptUserTurnResult => {
      const existing = this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE principal_id = ? AND request_id = ?"
      ).get(principalId, requestId) as TurnRow | undefined;
      if (existing) {
        const conversation = this.getConversation(principalId, conversationId);
        if (!conversation) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
        if (existing.request_fingerprint !== requestFingerprint ||
            existing.conversation_id !== conversationId) {
          throw new Error("DIALOGUE_IDEMPOTENCY_CONFLICT");
        }
        const turn = mapTurn(existing)!;
        const messageRow = this.database.prepare(
          "SELECT * FROM dialogue_messages WHERE id = ? AND conversation_id = ?"
        ).get(turn.userMessageId, conversationId) as MessageRow | undefined;
        const userMessage = mapMessage(messageRow);
        if (!userMessage) throw new Error("DIALOGUE_IDEMPOTENCY_RECORD_CORRUPT");
        return { turn, userMessage, duplicate: true };
      }

      const conversation = this.getConversation(principalId, conversationId);
      if (!conversation) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
      if (conversation.status !== "active") throw new Error("DIALOGUE_CONVERSATION_ARCHIVED");

      const turnId = randomUUID();
      const messageId = randomUUID();
      const now = new Date().toISOString();
      const sequenceNo = conversation.nextSequence;

      this.database.prepare(
        "UPDATE conversations SET next_sequence = next_sequence + 1, updated_at = ? WHERE id = ? AND principal_id = ?"
      ).run(now, conversationId, principalId);
      this.database.prepare(`
        INSERT INTO dialogue_turns
          (id, principal_id, conversation_id, request_id, request_fingerprint, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)
      `).run(turnId, principalId, conversationId, requestId, requestFingerprint, now, now);
      this.database.prepare(`
        INSERT INTO dialogue_messages
          (id, conversation_id, turn_id, sequence_no, role, content, status, created_at)
        VALUES (?, ?, ?, ?, 'user', ?, 'accepted', ?)
      `).run(messageId, conversationId, turnId, sequenceNo, content, now);
      this.database.prepare(
        "UPDATE dialogue_turns SET user_message_id = ? WHERE id = ?"
      ).run(messageId, turnId);
      if (sequenceNo === 1) this.database.prepare(`
        UPDATE conversations SET title = ?, updated_at = ?
        WHERE id = ? AND principal_id = ? AND title_locked = 0
          AND (title IS NULL OR trim(title) = '' OR title IN ('新聊天', '桂芬儿'))
      `).run(deriveConversationTitle(content), now, conversationId, principalId);

      const turn = mapTurn(this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE id = ?"
      ).get(turnId) as TurnRow)!;
      const userMessage = mapMessage(this.database.prepare(
        "SELECT * FROM dialogue_messages WHERE id = ?"
      ).get(messageId) as MessageRow)!;
      return { turn, userMessage, duplicate: false };
    });
    return accept.immediate();
  }

  markProcessing(principalId: string, turnId: string): DialogueTurnRecord {
    return this.transitionTurn(principalId, turnId, ["accepted"], "processing", null);
  }

  completeTurn(principalId: string, turnId: string, rawContent: string): DialogueTurnRecord {
    const content = rawContent.trim();
    if (!content || content.length > MAX_MESSAGE_LENGTH) throw new Error("DIALOGUE_INVALID_MESSAGE_CONTENT");
    const complete = this.database.transaction(() => {
      const turn = this.getTurn(principalId, turnId);
      if (!turn) throw new Error("DIALOGUE_TURN_NOT_FOUND");
      if (turn.status !== "accepted" && turn.status !== "processing") {
        throw new Error("DIALOGUE_INVALID_TURN_TRANSITION");
      }
      const conversation = this.getConversation(principalId, turn.conversationId);
      if (!conversation) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
      const messageId = randomUUID();
      const now = new Date().toISOString();
      const sequenceNo = conversation.nextSequence;
      this.database.prepare(
        "UPDATE conversations SET next_sequence = next_sequence + 1, updated_at = ? WHERE id = ? AND principal_id = ?"
      ).run(now, turn.conversationId, principalId);
      this.database.prepare(`
        INSERT INTO dialogue_messages
          (id, conversation_id, turn_id, sequence_no, role, content, status, created_at)
        VALUES (?, ?, ?, ?, 'assistant', ?, 'completed', ?)
      `).run(messageId, turn.conversationId, turnId, sequenceNo, content, now);
      this.database.prepare(`
        UPDATE dialogue_turns
        SET status = 'completed', assistant_message_id = ?, updated_at = ?, completed_at = ?
        WHERE id = ? AND principal_id = ?
      `).run(messageId, now, now, turnId, principalId);
      return this.getTurn(principalId, turnId);
    });
    const result = complete.immediate();
    if (!result) throw new Error("DIALOGUE_TURN_COMPLETION_FAILED");
    return result;
  }

  markFailed(principalId: string, turnId: string, errorCode: string): DialogueTurnRecord {
    return this.transitionTurn(principalId, turnId, ["accepted", "processing"], "failed", errorCode);
  }

  markIndeterminate(principalId: string, turnId: string, errorCode: string): DialogueTurnRecord {
    return this.transitionTurn(principalId, turnId, ["accepted", "processing"], "indeterminate", errorCode);
  }

  listPendingTurnsPage(
    principalId: string,
    limit = 100,
    afterRowId?: number,
    snapshotRowId?: number
  ): {
    turns: DialogueTurnRecord[];
    snapshotRowId: number | null;
    nextCursor: number | null;
  } {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 100));
    // SQLite rowid is the immutable insertion sequence for this table. Unlike
    // updated_at or random UUIDs, it preserves FIFO even for same-millisecond inserts.
    const highWater = snapshotRowId ?? (() => {
      const row = this.database.prepare(
        "SELECT MAX(t.rowid) AS row_id FROM dialogue_turns t WHERE t.principal_id = ? AND t.status IN ('accepted', 'processing', 'indeterminate') AND NOT EXISTS (SELECT 1 FROM dialogue_delivery_dispositions d WHERE d.turn_id = t.id)"
      ).get(principalId) as { row_id: number | null };
      return row.row_id;
    })();
    if (highWater === null) return { turns: [], snapshotRowId: null, nextCursor: null };

    const rows = this.database.prepare(`
      SELECT rowid AS recovery_row_id, * FROM dialogue_turns
      WHERE principal_id = ?
        AND status IN ('accepted', 'processing', 'indeterminate')
        AND rowid <= ?
        AND (? IS NULL OR rowid > ?)
        AND NOT EXISTS (SELECT 1 FROM dialogue_delivery_dispositions d WHERE d.turn_id = dialogue_turns.id)
      ORDER BY rowid ASC
      LIMIT ?
    `).all(principalId, highWater, afterRowId ?? null, afterRowId ?? null, safeLimit + 1) as (TurnRow & { recovery_row_id: number })[];
    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = pageRows.at(-1);
    return {
      turns: pageRows.map(row => mapTurn(row)!),
      snapshotRowId: highWater,
      nextCursor: hasMore && last ? last.recovery_row_id : null
    };
  }

  getDeliveryDisposition(principalId: string, turnId: string): DialogueDeliveryDispositionRecord | null {
    const row = this.database.prepare(
      "SELECT * FROM dialogue_delivery_dispositions WHERE principal_id = ? AND turn_id = ?"
    ).get(principalId, turnId) as DispositionRow | undefined;
    return mapDisposition(row);
  }

  abandonDelivery(
    principalId: string,
    requestId: string,
    actorDeviceId: string,
    rawReason: string | null = null
  ): DialogueDeliveryDispositionRecord {
    if (!actorDeviceId.trim() || actorDeviceId.length > 128) throw new Error("DIALOGUE_INVALID_DISPOSITION_ACTOR");
    if (rawReason !== null && (typeof rawReason !== "string" || rawReason.length > 500)) {
      throw new Error("DIALOGUE_INVALID_DISPOSITION_REASON");
    }
    const reason = rawReason?.trim() || null;
    const create = this.database.transaction(() => {
      const turn = this.getTurnByRequestId(principalId, requestId);
      if (!turn) throw new Error("DIALOGUE_TURN_NOT_FOUND");
      const existing = this.getDeliveryDisposition(principalId, turn.id);
      if (existing) return existing;
      if (turn.status !== "indeterminate") throw new Error("DIALOGUE_DISPOSITION_NOT_ALLOWED");
      const now = new Date().toISOString();
      const id = randomUUID();
      this.database.prepare(`
        INSERT INTO dialogue_delivery_dispositions
          (id, principal_id, turn_id, action, reason, actor_device_id, created_at)
        VALUES (?, ?, ?, 'abandon_delivery', ?, ?, ?)
      `).run(id, principalId, turn.id, reason, actorDeviceId, now);
      return this.getDeliveryDisposition(principalId, turn.id);
    });
    const result = create.immediate();
    if (!result) throw new Error("DIALOGUE_DISPOSITION_WRITE_FAILED");
    return result;
  }

  getTurnByRequestId(principalId: string, requestId: string): DialogueTurnRecord | null {
    const row = this.database.prepare(
      "SELECT * FROM dialogue_turns WHERE principal_id = ? AND request_id = ?"
    ).get(principalId, requestId) as TurnRow | undefined;
    return row ? mapTurn(row) : null;
  }

  getMessage(principalId: string, messageId: string): DialogueMessageRecord | null {
    const row = this.database.prepare(
      "SELECT dm.* FROM dialogue_messages dm INNER JOIN conversations c ON c.id = dm.conversation_id WHERE c.principal_id = ? AND dm.id = ?"
    ).get(principalId, messageId) as MessageRow | undefined;
    return mapMessage(row);
  }

  getTurn(principalId: string, turnId: string): DialogueTurnRecord | null {
    const row = this.database.prepare(
      "SELECT * FROM dialogue_turns WHERE principal_id = ? AND id = ?"
    ).get(principalId, turnId) as TurnRow | undefined;
    return mapTurn(row);
  }

  listMessages(principalId: string, conversationId: string, limit = 100, beforeSequence?: number): DialogueMessageRecord[] {
    if (!this.getConversation(principalId, conversationId)) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 200));
    const rows = beforeSequence === undefined
      ? this.database.prepare(
          "SELECT * FROM dialogue_messages WHERE conversation_id = ? ORDER BY sequence_no DESC LIMIT ?"
        ).all(conversationId, safeLimit) as MessageRow[]
      : this.database.prepare(
          "SELECT * FROM dialogue_messages WHERE conversation_id = ? AND sequence_no < ? ORDER BY sequence_no DESC LIMIT ?"
        ).all(conversationId, beforeSequence, safeLimit) as MessageRow[];
    return rows.reverse().map((row) => mapMessage(row)!);
  }

  archiveConversation(principalId: string, conversationId: string): ConversationRecord {
    const archive = this.database.transaction(() => {
      const conversation = this.getConversation(principalId, conversationId);
      if (!conversation) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
      this.database.prepare(
        "UPDATE conversations SET status = 'archived', updated_at = ? WHERE id = ? AND principal_id = ?"
      ).run(new Date().toISOString(), conversationId, principalId);
      return this.getConversation(principalId, conversationId);
    });
    const result = archive();
    if (!result) throw new Error("DIALOGUE_CONVERSATION_ARCHIVE_FAILED");
    return result;
  }

  private transitionTurn(
    principalId: string,
    turnId: string,
    allowed: DialogueTurnStatus[],
    next: DialogueTurnStatus,
    errorCode: string | null
  ): DialogueTurnRecord {
    const transition = this.database.transaction(() => {
      const current = this.getTurn(principalId, turnId);
      if (!current) throw new Error("DIALOGUE_TURN_NOT_FOUND");
      if (!allowed.includes(current.status)) throw new Error("DIALOGUE_INVALID_TURN_TRANSITION");
      const now = new Date().toISOString();
      this.database.prepare(
        "UPDATE dialogue_turns SET status = ?, error_code = ?, updated_at = ?, completed_at = ? WHERE id = ? AND principal_id = ?"
      ).run(next, errorCode, now, next === "failed" ? now : null, turnId, principalId);
      return this.getTurn(principalId, turnId);
    });
    const result = transition.immediate();
    if (!result) throw new Error("DIALOGUE_TURN_TRANSITION_FAILED");
    return result;
  }
}
