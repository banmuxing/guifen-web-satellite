import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { ContinuityRepository } from "../src/cognition/continuity.repository.js";

const databases: ReturnType<typeof openDatabase>[] = [];

function setup() {
  const database = openDatabase(":memory:");
  databases.push(database);
  const dialogue = new DialogueService(database);
  dialogue.provisionPrincipal("principal-a");
  dialogue.provisionPrincipal("principal-b");
  const conversation = dialogue.createConversation("principal-a");
  return { database, dialogue, conversation, continuity: new ContinuityRepository(database) };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("Core continuity persistence", () => {
  it("stores a source-hashed extractive dialogue summary and reuses it unchanged", () => {
    const state = setup();
    for (let index = 1; index <= 12; index += 1) {
      const accepted = state.dialogue.acceptUserMessage(
        "principal-a", state.conversation.id, "summary-" + index, "历史用户消息 " + index
      );
      state.dialogue.completeAssistantMessage(
        "principal-a", accepted.turn.id, "历史助手回复 " + index
      );
    }
    const current = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "summary-current", "当前问题"
    );
    const summary = state.continuity.getOrCreateDialogueSummary(
      "principal-a", state.conversation.id, current.userMessage.sequenceNo, 20
    );
    assert.ok(summary);
    assert.equal(summary.sourceStartSequence, 1);
    assert.equal(summary.sourceEndSequence, 5);
    assert.equal(summary.sourceMessageCount, 5);
    assert.match(summary.sourceSha256, /^[a-f0-9]{64}$/);
    assert.ok(summary.summaryText.includes("历史用户消息 1"));
    assert.ok(!summary.summaryText.includes("当前问题"));
    const reused = state.continuity.getOrCreateDialogueSummary(
      "principal-a", state.conversation.id, current.userMessage.sequenceNo, 20
    );
    assert.equal(reused?.id, summary.id);
    assert.equal((state.database.prepare(
      "SELECT COUNT(*) AS count FROM dialogue_summary_snapshots WHERE status = 'active'"
    ).get() as { count: number }).count, 1);
  });

  it("redacts credential-bearing messages from extractive summaries", () => {
    const state = setup();
    for (let index = 1; index <= 11; index += 1) {
      const accepted = state.dialogue.acceptUserMessage(
        "principal-a", state.conversation.id, "secret-" + index,
        index === 1 ? "我的密码是 example-secret-value" : "普通历史消息 " + index
      );
      state.dialogue.completeAssistantMessage("principal-a", accepted.turn.id, "回复 " + index);
    }
    const current = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "secret-current", "当前消息"
    );
    const summary = state.continuity.getOrCreateDialogueSummary(
      "principal-a", state.conversation.id, current.userMessage.sequenceNo, 20
    );
    assert.ok(summary);
    assert.ok(summary.summaryText.includes("[敏感内容已省略]"));
    assert.ok(!summary.summaryText.includes("example-secret-value"));
  });

  it("marks a summary stale and rebuilds it when source content hash changes", () => {
    const state = setup();
    for (let index = 1; index <= 12; index += 1) {
      const accepted = state.dialogue.acceptUserMessage(
        "principal-a", state.conversation.id, "tamper-" + index, "原始消息 " + index
      );
      state.dialogue.completeAssistantMessage("principal-a", accepted.turn.id, "原始回复 " + index);
    }
    const current = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "tamper-current", "当前问题"
    );
    const first = state.continuity.getOrCreateDialogueSummary(
      "principal-a", state.conversation.id, current.userMessage.sequenceNo, 20
    );
    assert.ok(first);
    state.database.prepare("UPDATE dialogue_messages SET content = ? WHERE sequence_no = 1 AND conversation_id = ?")
      .run("已修正的原始消息", state.conversation.id);
    const rebuilt = state.continuity.getOrCreateDialogueSummary(
      "principal-a", state.conversation.id, current.userMessage.sequenceNo, 20
    );
    assert.ok(rebuilt);
    assert.notEqual(rebuilt.id, first.id);
    assert.notEqual(rebuilt.sourceSha256, first.sourceSha256);
    const states = state.database.prepare(
      "SELECT status FROM dialogue_summary_snapshots WHERE principal_id = ? AND conversation_id = ? ORDER BY created_at"
    ).all("principal-a", state.conversation.id) as Array<{ status: string }>;
    assert.deepEqual(states.map(row => row.status), ["stale", "active"]);
  });

  it("does not expose another principal's summary or accept cross-principal conversation access", () => {
    const state = setup();
    for (let index = 1; index <= 11; index += 1) {
      const accepted = state.dialogue.acceptUserMessage(
        "principal-a", state.conversation.id, "isolation-" + index, "消息 " + index
      );
      state.dialogue.completeAssistantMessage("principal-a", accepted.turn.id, "回答 " + index);
    }
    const current = state.dialogue.acceptUserMessage(
      "principal-a", state.conversation.id, "isolation-current", "当前"
    );
    assert.ok(state.continuity.getOrCreateDialogueSummary(
      "principal-a", state.conversation.id, current.userMessage.sequenceNo, 20
    ));
    assert.throws(() => state.continuity.getOrCreateDialogueSummary(
      "principal-b", state.conversation.id, current.userMessage.sequenceNo, 20
    ), /DIALOGUE_CONVERSATION_NOT_FOUND/);
  });

  it("persists project snapshots only from confirmed source entries and invalidates changed snapshots", () => {
    const state = setup();
    const entry = {
      memoryId: "memory-project-a",
      memoryType: "project" as const,
      versionId: "version-1",
      content: "P2 当前完成跨会话召回，摘要仍待完成。",
      confirmationState: "user_confirmed" as const,
      sourceIds: ["source-1", "source-2"],
      recordedAt: "2026-12-23T00:00:00.000Z",
      validFrom: null,
      validUntil: null,
      expiresAt: null
    };
    const first = state.continuity.saveProjectStateSnapshot(
      "principal-a", state.conversation.id, [entry]
    );
    assert.ok(first);
    assert.deepEqual(state.continuity.getProjectStateSnapshot(
      "principal-a", state.conversation.id
    )?.entries, [entry]);

    const changed = state.continuity.saveProjectStateSnapshot(
      "principal-a", state.conversation.id, [{ ...entry, versionId: "version-2", content: "P2 已完成。" }]
    );
    assert.ok(changed);
    assert.notEqual(changed.id, first.id);
    const rows = state.database.prepare(
      "SELECT status FROM project_state_snapshots WHERE principal_id = ? AND conversation_id = ? ORDER BY created_at"
    ).all("principal-a", state.conversation.id) as Array<{ status: string }>;
    assert.deepEqual(rows.map(row => row.status), ["stale", "active"]);

    state.continuity.markProjectStateSnapshotStale("principal-a", changed.id);
    assert.equal(state.continuity.getProjectStateSnapshot(
      "principal-a", state.conversation.id
    ), null);
    assert.equal(state.continuity.getProjectStateSnapshot(
      "principal-b", state.conversation.id
    ), null);
  });

  it("rejects unconfirmed, empty-source, and cross-principal project snapshot entries", () => {
    const state = setup();
    const base = {
      memoryId: "memory-project-b",
      memoryType: "commitment" as const,
      versionId: "version-1",
      content: "待办",
      confirmationState: "user_confirmed" as const,
      sourceIds: ["source-1"],
      recordedAt: "2026-12-23T00:00:00.000Z",
      validFrom: null,
      validUntil: null,
      expiresAt: null
    };
    assert.throws(() => state.continuity.saveProjectStateSnapshot(
      "principal-a", state.conversation.id, [{ ...base, confirmationState: "unconfirmed" as never }]
    ), /CONTINUITY_INVALID_PROJECT_SNAPSHOT_ENTRY/);
    assert.throws(() => state.continuity.saveProjectStateSnapshot(
      "principal-a", state.conversation.id, [{ ...base, sourceIds: [] }]
    ), /CONTINUITY_INVALID_PROJECT_SNAPSHOT_ENTRY/);
    assert.throws(() => state.continuity.saveProjectStateSnapshot(
      "principal-b", state.conversation.id, [base]
    ), /DIALOGUE_CONVERSATION_NOT_FOUND/);
  });
});
