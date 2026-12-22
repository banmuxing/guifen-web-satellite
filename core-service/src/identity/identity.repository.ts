import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import { validateIdentityDocument } from "./identity.schema.js";
import type {
  IdentityDocument,
  IdentityEventRecord,
  IdentityVersionRecord,
  IdentityVersionStatus
} from "./identity.types.js";

interface IdentityVersionRow {
  id: string;
  version: number;
  status: IdentityVersionStatus;
  document_json: string;
  content_hash: string;
  change_summary: string;
  source: string;
  created_at: string;
  activated_at: string | null;
}

interface IdentityEventRow {
  id: string;
  version_id: string | null;
  event_type: string;
  actor: string;
  summary: string;
  created_at: string;
}

function serializeDocument(document: IdentityDocument): string {
  return JSON.stringify(document);
}

function hashDocument(json: string): string {
  return createHash("sha256").update(json, "utf8").digest("hex");
}

function mapVersion(row: IdentityVersionRow | undefined): IdentityVersionRecord | null {
  if (!row) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.document_json) as unknown;
  } catch {
    throw new Error("IDENTITY_DOCUMENT_INVALID_JSON");
  }
  const document = validateIdentityDocument(parsed);
  if (hashDocument(row.document_json) !== row.content_hash) {
    throw new Error("IDENTITY_CONTENT_HASH_MISMATCH");
  }
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    document,
    contentHash: row.content_hash,
    changeSummary: row.change_summary,
    source: row.source,
    createdAt: row.created_at,
    activatedAt: row.activated_at
  };
}

function mapEvent(row: IdentityEventRow): IdentityEventRecord {
  return {
    id: row.id,
    versionId: row.version_id,
    eventType: row.event_type,
    actor: row.actor,
    summary: row.summary,
    createdAt: row.created_at
  };
}

export class IdentityRepository {
  constructor(private readonly database: CoreDatabase) {}

  getCurrent(): IdentityVersionRecord | null {
    const row = this.database.prepare(`
      SELECT v.* FROM identity_state s
      JOIN identity_versions v ON v.id = s.active_version_id
      WHERE s.singleton_key = 1
    `).get() as IdentityVersionRow | undefined;
    return mapVersion(row);
  }

  getByVersion(version: number): IdentityVersionRecord | null {
    const row = this.database.prepare(
      "SELECT * FROM identity_versions WHERE version = ?"
    ).get(version) as IdentityVersionRow | undefined;
    return mapVersion(row);
  }

  listVersions(): IdentityVersionRecord[] {
    const rows = this.database.prepare(
      "SELECT * FROM identity_versions ORDER BY version DESC"
    ).all() as IdentityVersionRow[];
    return rows.map((row) => mapVersion(row)!);
  }

  listEvents(limit = 100): IdentityEventRecord[] {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 500));
    const rows = this.database.prepare(
      "SELECT * FROM identity_events ORDER BY created_at DESC, rowid DESC LIMIT ?"
    ).all(safeLimit) as IdentityEventRow[];
    return rows.map(mapEvent);
  }

  createDraft(document: IdentityDocument, summary: string, source: string, actor: string): IdentityVersionRecord {
    const now = new Date().toISOString();
    const id = randomUUID();
    const json = serializeDocument(document);
    const hash = hashDocument(json);

    const create = this.database.transaction(() => {
      const next = this.database.prepare(
        "SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM identity_versions"
      ).get() as { next_version: number };

      this.database.prepare(`
        INSERT INTO identity_versions
          (id, version, status, document_json, content_hash, change_summary, source, created_at)
        VALUES (?, ?, 'draft', ?, ?, ?, ?, ?)
      `).run(id, next.next_version, json, hash, summary, source, now);

      this.insertEvent(id, source.startsWith("rollback-from-v") ? "rolled_back" : "draft_created", actor, summary, now);
      return this.getByVersion(next.next_version);
    });

    const result = create();
    if (!result) throw new Error("Identity draft could not be read after creation");
    return result;
  }

  submitForReview(version: number, actor: string): IdentityVersionRecord {
    const transition = this.database.transaction(() => {
      const target = this.getByVersion(version);
      if (!target) throw new Error("IDENTITY_VERSION_NOT_FOUND");
      if (target.status !== "draft") throw new Error("IDENTITY_INVALID_STATUS_TRANSITION");

      this.database.prepare(
        "UPDATE identity_versions SET status = 'review' WHERE version = ?"
      ).run(version);
      this.insertEvent(target.id, "submitted_for_review", actor, "身份草稿提交审阅。");
      return this.getByVersion(version);
    });
    const result = transition();
    if (!result) throw new Error("Identity version could not be read after review submission");
    return result;
  }

  activate(version: number, actor: string): IdentityVersionRecord {
    const transition = this.database.transaction(() => {
      const target = this.getByVersion(version);
      if (!target) throw new Error("IDENTITY_VERSION_NOT_FOUND");
      if (target.status !== "review") throw new Error("IDENTITY_INVALID_STATUS_TRANSITION");
      const validatedDocument = validateIdentityDocument(target.document);
      if (hashDocument(serializeDocument(validatedDocument)) !== target.contentHash) {
        throw new Error("IDENTITY_CONTENT_HASH_MISMATCH");
      }

      const now = new Date().toISOString();
      const current = this.getCurrent();
      if (current) {
        this.database.prepare(
          "UPDATE identity_versions SET status = 'archived' WHERE id = ?"
        ).run(current.id);
      }
      this.database.prepare(
        "UPDATE identity_versions SET status = 'active', activated_at = ? WHERE id = ?"
      ).run(now, target.id);
      this.database.prepare(
        "UPDATE identity_state SET active_version_id = ?, updated_at = ? WHERE singleton_key = 1"
      ).run(target.id, now);
      this.insertEvent(target.id, "activated", actor, `身份版本 v${version} 已激活。`, now);
      return this.getByVersion(version);
    });
    const result = transition();
    if (!result) throw new Error("Identity version could not be read after activation");
    return result;
  }

  createRollbackDraft(sourceVersion: number, actor: string): IdentityVersionRecord {
    const source = this.getByVersion(sourceVersion);
    if (!source) throw new Error("IDENTITY_VERSION_NOT_FOUND");
    if (source.status !== "archived") throw new Error("IDENTITY_ROLLBACK_SOURCE_NOT_ARCHIVED");
    return this.createDraft(
      source.document,
      `回退草稿：基于历史身份版本 v${sourceVersion} 创建新版本。`,
      `rollback-from-v${sourceVersion}`,
      actor
    );
  }

  private insertEvent(
    versionId: string,
    eventType: string,
    actor: string,
    summary: string,
    createdAt = new Date().toISOString()
  ): void {
    this.database.prepare(`
      INSERT INTO identity_events (id, version_id, event_type, actor, summary, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), versionId, eventType, actor, summary, createdAt);
  }
}

export { hashDocument };
