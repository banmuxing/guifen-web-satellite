import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import {
  decryptProviderSecret,
  encryptProviderSecret,
  type EncryptedProviderSecret
} from "./provider-secret-encryption.js";

const SUPPORTED_PROVIDERS = {
  deepseek: "DeepSeek",
  openai: "OpenAI",
  gemini: "Google Gemini"
} as const;

type SupportedProviderId = keyof typeof SUPPORTED_PROVIDERS;

interface CredentialRow {
  provider_id: string;
  credential_id: string;
  key_version: number;
  algorithm: string;
  nonce: string;
  auth_tag: string;
  ciphertext: string;
  created_at: string;
  updated_at: string;
}

export interface ModelProviderCredentialStatus {
  readonly providerId: SupportedProviderId;
  readonly displayName: string;
  readonly configured: boolean;
  readonly credentialAccessible: boolean;
  readonly credentialCreatedAt: string | null;
  readonly credentialUpdatedAt: string | null;
}

function validateActor(actorId: string): void {
  if (typeof actorId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(actorId)) {
    throw new Error("CORE_MODEL_CREDENTIAL_ACTOR_INVALID");
  }
}

function isSupportedProvider(providerId: string): providerId is SupportedProviderId {
  return Object.hasOwn(SUPPORTED_PROVIDERS, providerId);
}

function mapStatus(
  providerId: SupportedProviderId,
  row: { created_at: string; updated_at: string } | undefined,
  credentialAccessible: boolean
): ModelProviderCredentialStatus {
  return {
    providerId,
    displayName: SUPPORTED_PROVIDERS[providerId],
    configured: row !== undefined,
    credentialAccessible,
    credentialCreatedAt: row?.created_at ?? null,
    credentialUpdatedAt: row?.updated_at ?? null
  };
}

export class ModelCredentialRepository {
  private masterKey: Buffer | null;

  constructor(
    private readonly database: CoreDatabase,
    masterKey?: Uint8Array
  ) {
    if (masterKey !== undefined && (!(masterKey instanceof Uint8Array) || masterKey.byteLength !== 32)) {
      throw new Error("CORE_CREDENTIAL_MASTER_KEY_INVALID");
    }
    this.masterKey = masterKey === undefined ? null : Buffer.from(masterKey);
  }

  get masterKeyAvailable(): boolean {
    return this.masterKey !== null;
  }

  private requireMasterKey(): Buffer {
    if (!this.masterKey) throw new Error("CORE_CREDENTIAL_MASTER_KEY_UNAVAILABLE");
    return this.masterKey;
  }

  listProviderStatuses(): ModelProviderCredentialStatus[] {
    return (Object.keys(SUPPORTED_PROVIDERS) as SupportedProviderId[]).map(providerId => {
      const row = this.database.prepare(
        "SELECT created_at, updated_at FROM model_credentials WHERE provider_id = ?"
      ).get(providerId) as { created_at: string; updated_at: string } | undefined;
      return mapStatus(providerId, row, this.masterKey !== null);
    });
  }

  saveProviderSecret(
    providerId: string,
    plaintext: string,
    actorId: string
  ): ModelProviderCredentialStatus {
    if (!isSupportedProvider(providerId)) throw new Error("CORE_MODEL_PROVIDER_UNSUPPORTED");
    validateActor(actorId);
    if (typeof plaintext !== "string" || plaintext.trim().length === 0) throw new Error("CORE_PROVIDER_SECRET_INVALID");
    const key = this.requireMasterKey();
    const now = new Date().toISOString();

    const save = this.database.transaction(() => {
      const existing = this.database.prepare(
        "SELECT credential_id, created_at FROM model_credentials WHERE provider_id = ?"
      ).get(providerId) as { credential_id: string; created_at: string } | undefined;
      const credentialId = existing?.credential_id ?? randomUUID();
      const envelope = encryptProviderSecret(
        plaintext,
        { providerId, credentialId },
        key
      );

      this.database.prepare(`
        INSERT INTO model_provider_configs (provider_id, display_name, created_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(provider_id) DO UPDATE SET
          display_name = excluded.display_name,
          updated_at = excluded.updated_at
      `).run(providerId, SUPPORTED_PROVIDERS[providerId], now, now);

      this.database.prepare(`
        INSERT INTO model_credentials (
          provider_id, credential_id, key_version, algorithm, nonce, auth_tag,
          ciphertext, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_id) DO UPDATE SET
          credential_id = excluded.credential_id,
          key_version = excluded.key_version,
          algorithm = excluded.algorithm,
          nonce = excluded.nonce,
          auth_tag = excluded.auth_tag,
          ciphertext = excluded.ciphertext,
          updated_at = excluded.updated_at
      `).run(
        providerId, credentialId, envelope.version, envelope.algorithm,
        envelope.nonce, envelope.authTag, envelope.ciphertext,
        existing?.created_at ?? now, now
      );

      this.database.prepare(`
        INSERT INTO model_credential_audits (id, provider_id, credential_id, action, actor_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), providerId, credentialId, existing ? "replaced" : "created", actorId, now);
    });
    save.immediate();

    const row = this.database.prepare(
      "SELECT created_at, updated_at FROM model_credentials WHERE provider_id = ?"
    ).get(providerId) as { created_at: string; updated_at: string } | undefined;
    return mapStatus(providerId, row, this.masterKey !== null);
  }

  getProviderSecret(providerId: string): string | null {
    if (!isSupportedProvider(providerId)) throw new Error("CORE_MODEL_PROVIDER_UNSUPPORTED");
    const row = this.database.prepare(
      "SELECT * FROM model_credentials WHERE provider_id = ?"
    ).get(providerId) as CredentialRow | undefined;
    if (!row) return null;

    const envelope: EncryptedProviderSecret = {
      version: row.key_version as 1,
      algorithm: row.algorithm as "aes-256-gcm",
      nonce: row.nonce,
      authTag: row.auth_tag,
      ciphertext: row.ciphertext
    };
    return decryptProviderSecret(
      envelope,
      { providerId, credentialId: row.credential_id },
      this.requireMasterKey()
    );
  }

  deleteProviderSecret(providerId: string, actorId: string): boolean {
    if (!isSupportedProvider(providerId)) throw new Error("CORE_MODEL_PROVIDER_UNSUPPORTED");
    validateActor(actorId);
    const now = new Date().toISOString();
    const remove = this.database.transaction(() => {
      const existing = this.database.prepare(
        "SELECT credential_id FROM model_credentials WHERE provider_id = ?"
      ).get(providerId) as { credential_id: string } | undefined;
      if (!existing) return false;
      this.database.prepare("DELETE FROM model_credentials WHERE provider_id = ?").run(providerId);
      this.database.prepare(`
        INSERT INTO model_credential_audits (id, provider_id, credential_id, action, actor_id, created_at)
        VALUES (?, ?, ?, 'deleted', ?, ?)
      `).run(randomUUID(), providerId, existing.credential_id, actorId, now);
      return true;
    });
    return remove.immediate();
  }

  dispose(): void {
    this.masterKey?.fill(0);
    this.masterKey = null;
  }
}
