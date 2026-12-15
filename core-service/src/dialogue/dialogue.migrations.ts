import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

function applyDialogueSchema(database: CoreDatabase): void {
  database.exec(`
    CREATE TABLE principals (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    );

    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      title TEXT,
      status TEXT NOT NULL CHECK(status IN ('active', 'archived')),
      next_sequence INTEGER NOT NULL DEFAULT 1 CHECK(next_sequence > 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX conversations_principal_updated
      ON conversations(principal_id, updated_at DESC);

    CREATE TABLE dialogue_turns (
      id TEXT PRIMARY KEY,
      principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
      request_id TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('accepted', 'processing', 'completed', 'failed', 'indeterminate')),
      user_message_id TEXT,
      assistant_message_id TEXT,
      error_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      UNIQUE(principal_id, request_id),
      UNIQUE(id, conversation_id)
    );

    CREATE INDEX dialogue_turns_conversation_created
      ON dialogue_turns(conversation_id, created_at);

    CREATE TABLE dialogue_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
      turn_id TEXT NOT NULL,
      sequence_no INTEGER NOT NULL CHECK(sequence_no > 0),
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('accepted', 'completed')),
      created_at TEXT NOT NULL,
      UNIQUE(conversation_id, sequence_no),
      FOREIGN KEY(turn_id, conversation_id)
        REFERENCES dialogue_turns(id, conversation_id) ON DELETE RESTRICT
    );

    CREATE INDEX dialogue_messages_conversation_sequence
      ON dialogue_messages(conversation_id, sequence_no);

    CREATE TRIGGER dialogue_turn_user_message_guard
    BEFORE UPDATE OF user_message_id ON dialogue_turns
    WHEN NEW.user_message_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM dialogue_messages
        WHERE id = NEW.user_message_id
          AND turn_id = NEW.id
          AND conversation_id = NEW.conversation_id
          AND role = 'user'
      )
    BEGIN
      SELECT RAISE(ABORT, 'dialogue user message must belong to its turn');
    END;

    CREATE TRIGGER dialogue_turn_assistant_message_guard
    BEFORE UPDATE OF assistant_message_id ON dialogue_turns
    WHEN NEW.assistant_message_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM dialogue_messages
        WHERE id = NEW.assistant_message_id
          AND turn_id = NEW.id
          AND conversation_id = NEW.conversation_id
          AND role = 'assistant'
      )
    BEGIN
      SELECT RAISE(ABORT, 'dialogue assistant message must belong to its turn');
    END;
  `);
}

export const dialogueMigrationV2: CoreMigration = {
  version: 2,
  name: "dialogue_principals_conversations_turns_messages",
  up: applyDialogueSchema
};
