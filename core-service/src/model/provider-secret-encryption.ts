import { constants, openSync, closeSync, fstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm" as const;
const ENVELOPE_VERSION = 1 as const;
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MAX_SECRET_BYTES = 4096;
const CONTEXT_PREFIX = "guifen-core/provider-secret/v1";

export interface ProviderSecretContext {
  readonly providerId: string;
  readonly credentialId: string;
}

export interface EncryptedProviderSecret {
  readonly version: typeof ENVELOPE_VERSION;
  readonly algorithm: typeof ALGORITHM;
  readonly nonce: string;
  readonly authTag: string;
  readonly ciphertext: string;
}

function validateContext(context: ProviderSecretContext): void {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(context.providerId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(context.credentialId)) {
    throw new Error("CORE_PROVIDER_SECRET_CONTEXT_INVALID");
  }
}

function validateKey(key: Uint8Array): void {
  if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
    throw new Error("CORE_CREDENTIAL_MASTER_KEY_INVALID");
  }
}

function associatedData(context: ProviderSecretContext): Buffer {
  validateContext(context);
  return Buffer.from(
    CONTEXT_PREFIX + "\u0000" + context.providerId + "\u0000" + context.credentialId,
    "utf8"
  );
}

/** AES-256-GCM encryption with provider/credential binding via authenticated AAD. */
export function encryptProviderSecret(
  plaintext: string,
  context: ProviderSecretContext,
  key: Uint8Array
): EncryptedProviderSecret {
  validateKey(key);
  if (typeof plaintext !== "string" || plaintext.length === 0 ||
      Buffer.byteLength(plaintext, "utf8") > MAX_SECRET_BYTES) {
    throw new Error("CORE_PROVIDER_SECRET_INVALID");
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce);
  cipher.setAAD(associatedData(context));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    version: ENVELOPE_VERSION,
    algorithm: ALGORITHM,
    nonce: nonce.toString("base64url"),
    authTag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url")
  };
}

/** Decryption failures are intentionally generic and never expose secret material. */
export function decryptProviderSecret(
  envelope: EncryptedProviderSecret,
  context: ProviderSecretContext,
  key: Uint8Array
): string {
  validateKey(key);
  validateContext(context);
  if (!envelope || envelope.version !== ENVELOPE_VERSION ||
      envelope.algorithm !== ALGORITHM ||
      typeof envelope.nonce !== "string" ||
      typeof envelope.authTag !== "string" ||
      typeof envelope.ciphertext !== "string") {
    throw new Error("CORE_PROVIDER_SECRET_ENVELOPE_INVALID");
  }
  try {
    const nonce = Buffer.from(envelope.nonce, "base64url");
    const authTag = Buffer.from(envelope.authTag, "base64url");
    const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
    if (nonce.byteLength !== NONCE_BYTES || authTag.byteLength !== AUTH_TAG_BYTES ||
        ciphertext.byteLength < 1 || ciphertext.byteLength > MAX_SECRET_BYTES) {
      throw new Error("invalid envelope lengths");
    }
    const decipher = createDecipheriv(ALGORITHM, key, nonce);
    decipher.setAAD(associatedData(context));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    if (plaintext.length === 0 || Buffer.byteLength(plaintext, "utf8") > MAX_SECRET_BYTES) {
      throw new Error("invalid plaintext");
    }
    return plaintext;
  } catch {
    throw new Error("CORE_PROVIDER_SECRET_DECRYPTION_FAILED");
  }
}

/**
 * Reads a 32-byte master key encoded as exactly 64 hexadecimal characters.
 * Requires an absolute, regular, non-symlinked file inaccessible to group/other users.
 */
export function loadCredentialMasterKeyFile(path: string): Buffer {
  if (typeof path !== "string" || !isAbsolute(path)) {
    throw new Error("CORE_CREDENTIAL_MASTER_KEY_FILE_INVALID");
  }
  let descriptor: number | undefined;
  try {
    const noFollow = constants.O_NOFOLLOW ?? 0;
    descriptor = openSync(path, constants.O_RDONLY | noFollow);
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size < 64 || stat.size > 65 || (stat.mode & 0o077) !== 0) {
      throw new Error("invalid key file");
    }
    const encoded = readFileSync(descriptor, "utf8").trim();
    if (!/^[a-fA-F0-9]{64}$/.test(encoded)) throw new Error("invalid key encoding");
    return Buffer.from(encoded, "hex");
  } catch {
    throw new Error("CORE_CREDENTIAL_MASTER_KEY_FILE_INVALID");
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}
