export type ConversationStatus = "active" | "archived";
export type DialogueTurnStatus = "accepted" | "processing" | "completed" | "failed" | "indeterminate";
export type DialogueMessageRole = "user" | "assistant";
export type DialogueMessageStatus = "accepted" | "completed";

export interface ConversationRecord {
  id: string;
  principalId: string;
  title: string | null;
  status: ConversationStatus;
  nextSequence: number;
  createdAt: string;
  updatedAt: string;
}

export interface DialogueTurnRecord {
  id: string;
  principalId: string;
  conversationId: string;
  requestId: string;
  requestFingerprint: string;
  status: DialogueTurnStatus;
  userMessageId: string | null;
  assistantMessageId: string | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface DialogueMessageRecord {
  id: string;
  conversationId: string;
  turnId: string;
  sequenceNo: number;
  role: DialogueMessageRole;
  content: string;
  status: DialogueMessageStatus;
  createdAt: string;
}

export interface AcceptUserTurnResult {
  turn: DialogueTurnRecord;
  userMessage: DialogueMessageRecord;
  duplicate: boolean;
}


export interface DialogueDeliveryDispositionRecord {
  id: string;
  principalId: string;
  turnId: string;
  action: "abandon_delivery";
  reason: string | null;
  actorDeviceId: string;
  createdAt: string;
}
