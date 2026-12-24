import type { CoreDatabase } from "../database.js";
import { DialogueRepository } from "./dialogue.repository.js";
import type {
  AcceptUserTurnResult,
  ConversationRecord,
  DialogueMessageRecord,
  DialogueTurnRecord,
  DialogueDeliveryDispositionRecord
} from "./dialogue.types.js";

function validatePrincipalId(principalId: string): string {
  if (typeof principalId !== "string" || !principalId.trim() || principalId.length > 128) {
    throw new Error("DIALOGUE_INVALID_PRINCIPAL_ID");
  }
  return principalId.trim();
}

function validateConversationTitle(title: string | null): string | null {
  if (title === null) return null;
  if (typeof title !== "string" || title.length > 200) {
    throw new Error("DIALOGUE_INVALID_CONVERSATION_TITLE");
  }
  const normalized = title.trim();
  return normalized.length ? normalized : null;
}

/**
 * Application-facing Dialogue boundary.
 *
 * This service persists and reads dialogue facts only. It deliberately does not
 * call ModelService: model orchestration belongs to the next Cognition step.
 */
export class DialogueService {
  private readonly repository: DialogueRepository;

  constructor(database: CoreDatabase) {
    this.repository = new DialogueRepository(database);
  }

  /** Internal bootstrap hook; this is not an authentication or public registration API. */
  provisionPrincipal(principalId: string): void {
    this.repository.createPrincipal(validatePrincipalId(principalId));
  }

  createConversation(principalId: string, title: string | null = null, conversationId?: string): ConversationRecord {
    if (conversationId !== undefined &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(conversationId)) {
      throw new Error("DIALOGUE_INVALID_CONVERSATION_ID");
    }
    return this.repository.createConversation(
      validatePrincipalId(principalId),
      validateConversationTitle(title),
      conversationId
    );
  }

  renameConversation(principalId: string, conversationId: string, title: string): ConversationRecord {
    return this.repository.renameConversation(validatePrincipalId(principalId), conversationId, validateConversationTitle(title) ?? "");
  }

  listConversations(principalId: string, limit = 50, beforeUpdatedAt?: string): ConversationRecord[] {
    return this.repository.listConversations(
      validatePrincipalId(principalId),
      limit,
      beforeUpdatedAt
    );
  }

  getConversation(principalId: string, conversationId: string): ConversationRecord | null {
    return this.repository.getConversation(
      validatePrincipalId(principalId),
      conversationId
    );
  }

  acceptUserMessage(
    principalId: string,
    conversationId: string,
    requestId: string,
    content: string
  ): AcceptUserTurnResult {
    return this.repository.acceptUserTurn(
      validatePrincipalId(principalId),
      conversationId,
      requestId,
      content
    );
  }

  markProcessing(principalId: string, turnId: string): DialogueTurnRecord {
    return this.repository.markProcessing(validatePrincipalId(principalId), turnId);
  }

  completeAssistantMessage(
    principalId: string,
    turnId: string,
    content: string
  ): DialogueTurnRecord {
    return this.repository.completeTurn(validatePrincipalId(principalId), turnId, content);
  }

  markFailed(principalId: string, turnId: string, errorCode: string): DialogueTurnRecord {
    return this.repository.markFailed(validatePrincipalId(principalId), turnId, errorCode);
  }

  markIndeterminate(principalId: string, turnId: string, errorCode: string): DialogueTurnRecord {
    return this.repository.markIndeterminate(validatePrincipalId(principalId), turnId, errorCode);
  }

  listPendingTurnsPage(
    principalId: string,
    limit = 100,
    afterRowId?: number,
    snapshotRowId?: number
  ) {
    return this.repository.listPendingTurnsPage(
      validatePrincipalId(principalId), limit, afterRowId, snapshotRowId
    );
  }

  abandonDelivery(principalId: string, requestId: string, actorDeviceId: string, reason: string | null = null): DialogueDeliveryDispositionRecord {
    return this.repository.abandonDelivery(validatePrincipalId(principalId), requestId, actorDeviceId, reason);
  }

  getDeliveryDisposition(principalId: string, turnId: string): DialogueDeliveryDispositionRecord | null {
    return this.repository.getDeliveryDisposition(validatePrincipalId(principalId), turnId);
  }

  getTurnByRequestId(principalId: string, requestId: string): DialogueTurnRecord | null {
    return this.repository.getTurnByRequestId(validatePrincipalId(principalId), requestId);
  }

  getMessage(principalId: string, messageId: string): DialogueMessageRecord | null {
    return this.repository.getMessage(validatePrincipalId(principalId), messageId);
  }

  getTurn(principalId: string, turnId: string): DialogueTurnRecord | null {
    return this.repository.getTurn(validatePrincipalId(principalId), turnId);
  }

  getHistory(
    principalId: string,
    conversationId: string,
    limit = 100,
    beforeSequence?: number
  ): DialogueMessageRecord[] {
    return this.repository.listMessages(
      validatePrincipalId(principalId),
      conversationId,
      limit,
      beforeSequence
    );
  }

  archiveConversation(principalId: string, conversationId: string): ConversationRecord {
    return this.repository.archiveConversation(
      validatePrincipalId(principalId),
      conversationId
    );
  }
}
