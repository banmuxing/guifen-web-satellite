import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import { normalizeGrowthCode } from "./growth-event.repository.js";

export interface GrowthReflectionEvent {
  readonly id: string;
  readonly eventType: string;
  readonly subject: string;
  readonly summary: string;
  readonly occurredAt: string;
}

export interface GrowthReflectionRun {
  readonly id: string;
  readonly principalId: string;
  readonly policyVersion: number;
  readonly status: "running" | "completed" | "failed" | "indeterminate";
  readonly sourceHash: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly candidateCount: number;
  readonly errorCode: string | null;
  readonly actorId: string;
  readonly createdAt: string;
  readonly startedAt: string;
  readonly completedAt: string | null;
}

export interface GrowthReflectionItem {
  readonly id: string;
  readonly candidateKeySha256: string;
  readonly memoryId: string | null;
  readonly outcome: "proposed" | "potential_conflict" | "duplicate" | "rejected_invalid" | "rejected_sensitive";
  readonly sourceEventIds: string[];
  readonly reasonCode: string;
  readonly explanation: string;
  readonly recordedAt: string;
}

export interface GrowthReflectionRunDetails {
  readonly run: GrowthReflectionRun;
  readonly events: GrowthReflectionEvent[];
  readonly items: GrowthReflectionItem[];
}

function mapRun(row: Record<string, unknown>): GrowthReflectionRun {
  return {
    id: String(row.id), principalId: String(row.principal_id),
    policyVersion: Number(row.policy_version),
    status: row.status as GrowthReflectionRun["status"],
    sourceHash: String(row.source_hash),
    inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
    candidateCount: Number(row.candidate_count),
    errorCode: row.error_code === null ? null : String(row.error_code),
    actorId: String(row.actor_id), createdAt: String(row.created_at),
    startedAt: String(row.started_at),
    completedAt: row.completed_at === null ? null : String(row.completed_at)
  };
}

export class GrowthReflectionRepository {
  constructor(private readonly database: CoreDatabase) {}

  reserveRun(principalId: string, actorId: string, maxEvents = 20, maxSourceChars = 6_000): {
    run: GrowthReflectionRun; events: GrowthReflectionEvent[];
  } {
    const reserve = this.database.transaction(() => {
      const principal = this.database.prepare("SELECT 1 FROM principals WHERE id = ?").get(principalId);
      if (!principal) throw new Error("GROWTH_REFLECTION_PRINCIPAL_NOT_FOUND");
      const active = this.database.prepare(
        "SELECT id FROM growth_reflection_runs WHERE principal_id = ? AND status = 'running' LIMIT 1"
      ).get(principalId);
      if (active) throw new Error("GROWTH_REFLECTION_ALREADY_RUNNING");
      const events = this.database.prepare(`
        SELECT event.id, event.event_type, event.subject, event.summary, event.occurred_at
        FROM growth_events AS event
        WHERE event.principal_id = ? AND event.origin = 'automatic'
          AND event.verification_status IN ('user_confirmed', 'system_verified')
          AND NOT EXISTS (
            SELECT 1 FROM growth_reflection_run_events AS used
            WHERE used.principal_id = event.principal_id AND used.growth_event_id = event.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM growth_event_memory_links AS linked
            WHERE linked.principal_id = event.principal_id AND linked.growth_event_id = event.id
          )
        ORDER BY event.occurred_at ASC, event.id ASC
        LIMIT ?
      `).all(principalId, maxEvents) as Array<{
        id: string; event_type: string; subject: string; summary: string; occurred_at: string;
      }>;
      if (events.length < 2) throw new Error("GROWTH_REFLECTION_NOT_ENOUGH_NEW_EXPERIENCES");
      const mapped: GrowthReflectionEvent[] = [];
      let sourceChars = 0;
      for (const event of events) {
        const candidate: GrowthReflectionEvent = {
          id: event.id, eventType: event.event_type, subject: event.subject,
          summary: event.summary, occurredAt: event.occurred_at
        };
        const cost = JSON.stringify(candidate).length;
        if (sourceChars + cost > maxSourceChars) break;
        mapped.push(candidate);
        sourceChars += cost;
      }
      if (mapped.length < 2) throw new Error("GROWTH_REFLECTION_NOT_ENOUGH_NEW_EXPERIENCES");
      const sourceHash = createHash("sha256").update(JSON.stringify(mapped), "utf8").digest("hex");
      const now = new Date().toISOString();
      const id = randomUUID();
      this.database.prepare(`
        INSERT INTO growth_reflection_runs (
          id, principal_id, policy_version, status, source_hash,
          candidate_count, actor_id, created_at, started_at
        ) VALUES (?, ?, 1, 'running', ?, 0, ?, ?, ?)
      `).run(id, principalId, sourceHash, actorId, now, now);
      const insert = this.database.prepare(`
        INSERT INTO growth_reflection_run_events
          (id, principal_id, run_id, growth_event_id, event_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const event of mapped) {
        const eventHash = createHash("sha256").update(JSON.stringify(event), "utf8").digest("hex");
        insert.run(randomUUID(), principalId, id, event.id, eventHash, now);
      }
      const row = this.database.prepare("SELECT * FROM growth_reflection_runs WHERE id = ? AND principal_id = ?")
        .get(id, principalId) as Record<string, unknown>;
      return { run: mapRun(row), events: mapped };
    });
    return reserve.immediate();
  }

  getRunEvents(principalId: string, runId: string): GrowthReflectionEvent[] {
    const rows = this.database.prepare(`
      SELECT event.id, event.event_type, event.subject, event.summary, event.occurred_at,
             event.verification_status, event.origin, used.event_hash
      FROM growth_reflection_run_events AS used
      INNER JOIN growth_events AS event
        ON event.principal_id = used.principal_id AND event.id = used.growth_event_id
      WHERE used.principal_id = ? AND used.run_id = ?
      ORDER BY event.occurred_at ASC, event.id ASC
    `).all(principalId, runId) as Array<{
      id: string; event_type: string; subject: string; summary: string; occurred_at: string;
      verification_status: string; origin: string; event_hash: string;
    }>;
    const events = rows.filter(row => row.origin === "automatic" &&
      (row.verification_status === "user_confirmed" || row.verification_status === "system_verified"))
      .map(row => ({
        id: row.id, eventType: row.event_type, subject: row.subject,
        summary: row.summary, occurredAt: row.occurred_at
      }));
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index]!;
      const row = rows.find(item => item.id === event.id)!;
      const eventHash = createHash("sha256").update(JSON.stringify(event), "utf8").digest("hex");
      if (eventHash !== row.event_hash) throw new Error("GROWTH_REFLECTION_EVENT_HASH_MISMATCH");
    }
    return events;
  }

  recordItem(input: {
    principalId: string; runId: string; candidateKeySha256: string;
    memoryId: string | null; outcome: GrowthReflectionItem["outcome"];
    sourceEventIds: string[]; reasonCode: string; explanation: string;
  }): void {
    this.database.prepare(`
      INSERT INTO growth_reflection_items (
        id, principal_id, run_id, candidate_key_sha256, memory_id,
        outcome, source_event_ids_json, reason_code, explanation, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(), input.principalId, input.runId, input.candidateKeySha256,
      input.memoryId, input.outcome, JSON.stringify(input.sourceEventIds),
      normalizeGrowthCode(input.reasonCode), input.explanation.slice(0, 1000),
      new Date().toISOString()
    );
  }

  completeRun(principalId: string, runId: string, input: {
    inputTokens: number | null; outputTokens: number | null; candidateCount: number;
  }): void {
    this.database.prepare(`
      UPDATE growth_reflection_runs
      SET status = 'completed', input_tokens = ?, output_tokens = ?,
          candidate_count = ?, completed_at = ?, error_code = NULL
      WHERE id = ? AND principal_id = ? AND status = 'running'
    `).run(input.inputTokens, input.outputTokens, input.candidateCount, new Date().toISOString(), runId, principalId);
  }

  failRun(principalId: string, runId: string, errorCode: string): void {
    this.database.prepare(`
      UPDATE growth_reflection_runs
      SET status = 'failed', error_code = ?, completed_at = ?
      WHERE id = ? AND principal_id = ? AND status = 'running'
    `).run(normalizeGrowthCode(errorCode), new Date().toISOString(), runId, principalId);
  }

  recoverInterruptedRuns(): number {
    const now = new Date().toISOString();
    return this.database.prepare(`
      UPDATE growth_reflection_runs
      SET status = 'indeterminate', error_code = 'CORE_RESTART_DURING_GROWTH_REFLECTION',
          completed_at = ?
      WHERE status = 'running'
    `).run(now).changes;
  }

  listRuns(principalId: string, limit = 20): GrowthReflectionRun[] {
    const rows = this.database.prepare(`
      SELECT * FROM growth_reflection_runs
      WHERE principal_id = ? ORDER BY created_at DESC, id DESC LIMIT ?
    `).all(principalId, Math.max(1, Math.min(100, Math.floor(limit)))) as Array<Record<string, unknown>>;
    return rows.map(mapRun);
  }

  getRunDetails(principalId: string, runId: string): GrowthReflectionRunDetails | null {
    const row = this.database.prepare("SELECT * FROM growth_reflection_runs WHERE principal_id = ? AND id = ?")
      .get(principalId, runId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const items = this.database.prepare(`
      SELECT id, candidate_key_sha256, memory_id, outcome, source_event_ids_json,
             reason_code, explanation, recorded_at
      FROM growth_reflection_items WHERE principal_id = ? AND run_id = ?
      ORDER BY recorded_at, id
    `).all(principalId, runId) as Array<Record<string, unknown>>;
    return {
      run: mapRun(row),
      events: this.getRunEvents(principalId, runId),
      items: items.map(item => ({
        id: String(item.id), candidateKeySha256: String(item.candidate_key_sha256),
        memoryId: item.memory_id === null ? null : String(item.memory_id),
        outcome: item.outcome as GrowthReflectionItem["outcome"],
        sourceEventIds: JSON.parse(String(item.source_event_ids_json)) as string[],
        reasonCode: String(item.reason_code), explanation: String(item.explanation),
        recordedAt: String(item.recorded_at)
      }))
    };
  }
}
