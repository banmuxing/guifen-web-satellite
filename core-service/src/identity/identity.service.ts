import type { CoreDatabase } from "../database.js";
import { validateIdentityDocument } from "./identity.schema.js";
import { IdentityRepository } from "./identity.repository.js";
import type { IdentityDocument, IdentityVersionRecord } from "./identity.types.js";

export class IdentityService {
  private readonly repository: IdentityRepository;

  constructor(database: CoreDatabase) {
    this.repository = new IdentityRepository(database);
  }

  getCurrent(): IdentityVersionRecord | null {
    return this.repository.getCurrent();
  }

  getVersion(version: number): IdentityVersionRecord | null {
    return this.repository.getByVersion(version);
  }

  listVersions(): IdentityVersionRecord[] {
    return this.repository.listVersions();
  }

  listEvents(limit?: number) {
    return this.repository.listEvents(limit);
  }

  createDraft(input: unknown, summary: string, source = "user"): IdentityVersionRecord {
    const document = validateIdentityDocument(input);
    if (summary.trim().length === 0 || summary.length > 1000) {
      throw new Error("IDENTITY_INVALID_CHANGE_SUMMARY");
    }
    if (source.trim().length === 0 || source.length > 100) {
      throw new Error("IDENTITY_INVALID_SOURCE");
    }
    return this.repository.createDraft(document, summary, source);
  }

  submitForReview(version: number): IdentityVersionRecord {
    return this.repository.submitForReview(version);
  }

  activate(version: number): IdentityVersionRecord {
    return this.repository.activate(version);
  }

  createRollbackDraft(sourceVersion: number): IdentityVersionRecord {
    return this.repository.createRollbackDraft(sourceVersion);
  }
}

export type { IdentityDocument };
