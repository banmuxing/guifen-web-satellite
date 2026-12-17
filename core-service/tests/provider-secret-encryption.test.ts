import assert from "node:assert/strict";
import { mkdtempSync, chmodSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  decryptProviderSecret,
  encryptProviderSecret,
  loadCredentialMasterKeyFile
} from "../src/model/provider-secret-encryption.js";

const context = { providerId: "deepseek", credentialId: "cred_test_1" };
const key = Buffer.from("0123456789abcdef0123456789abcdef", "utf8");

test("encrypts and decrypts provider secrets without storing plaintext", () => {
  const secret = "provider-api-key-never-store-in-plaintext";
  const envelope = encryptProviderSecret(secret, context, key);
  assert.notEqual(envelope.ciphertext, Buffer.from(secret).toString("base64url"));
  assert.equal(decryptProviderSecret(envelope, context, key), secret);
  assert.equal(envelope.algorithm, "aes-256-gcm");
  assert.equal(envelope.version, 1);
});

test("uses a fresh nonce for each encryption", () => {
  const first = encryptProviderSecret("same-secret", context, key);
  const second = encryptProviderSecret("same-secret", context, key);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.ciphertext, second.ciphertext);
});

test("binds ciphertext to provider and credential identifiers", () => {
  const envelope = encryptProviderSecret("secret", context, key);
  assert.throws(() => decryptProviderSecret(envelope, { ...context, providerId: "other-provider" }, key),
    /CORE_PROVIDER_SECRET_DECRYPTION_FAILED/);
  assert.throws(() => decryptProviderSecret(envelope, { ...context, credentialId: "cred_other" }, key),
    /CORE_PROVIDER_SECRET_DECRYPTION_FAILED/);
});

test("rejects tampered ciphertext and wrong keys", () => {
  const envelope = encryptProviderSecret("secret", context, key);
  const changed = envelope.ciphertext.slice(0, -1) + (envelope.ciphertext.endsWith("A") ? "B" : "A");
  assert.throws(() => decryptProviderSecret({ ...envelope, ciphertext: changed }, context, key),
    /CORE_PROVIDER_SECRET_DECRYPTION_FAILED/);
  assert.throws(() => decryptProviderSecret(envelope, context, Buffer.alloc(32, 7)),
    /CORE_PROVIDER_SECRET_DECRYPTION_FAILED/);
});

test("rejects invalid context, empty or oversized secrets, and invalid keys", () => {
  assert.throws(() => encryptProviderSecret("", context, key), /CORE_PROVIDER_SECRET_INVALID/);
  assert.throws(() => encryptProviderSecret("x".repeat(4097), context, key), /CORE_PROVIDER_SECRET_INVALID/);
  assert.throws(() => encryptProviderSecret("secret", context, Buffer.alloc(16)),
    /CORE_CREDENTIAL_MASTER_KEY_INVALID/);
  assert.throws(() => encryptProviderSecret("secret", { ...context, providerId: "../other" }, key),
    /CORE_PROVIDER_SECRET_CONTEXT_INVALID/);
});

test("rejects unsupported and malformed envelopes", () => {
  const envelope = encryptProviderSecret("secret", context, key);
  assert.throws(() => decryptProviderSecret({ ...envelope, version: 2 } as never, context, key),
    /CORE_PROVIDER_SECRET_ENVELOPE_INVALID/);
  assert.throws(() => decryptProviderSecret({ ...envelope, nonce: "bad" }, context, key),
    /CORE_PROVIDER_SECRET_DECRYPTION_FAILED/);
});

test("loads a protected 32-byte master key file", () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-key-"));
  try {
    const path = join(directory, "master.key");
    writeFileSync(path, "ab".repeat(32) + "\n", { mode: 0o600 });
    chmodSync(path, 0o400);
    assert.equal(loadCredentialMasterKeyFile(path).toString("hex"), "ab".repeat(32));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects weakly protected, malformed and relative master key files", () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-key-invalid-"));
  try {
    const path = join(directory, "master.key");
    writeFileSync(path, "ab".repeat(32), { mode: 0o644 });
    chmodSync(path, 0o644);
    assert.throws(() => loadCredentialMasterKeyFile(path), /CORE_CREDENTIAL_MASTER_KEY_FILE_INVALID/);
    chmodSync(path, 0o400);
    writeFileSync(path, "not-a-key");
    assert.throws(() => loadCredentialMasterKeyFile(path), /CORE_CREDENTIAL_MASTER_KEY_FILE_INVALID/);
    assert.throws(() => loadCredentialMasterKeyFile("relative/master.key"),
      /CORE_CREDENTIAL_MASTER_KEY_FILE_INVALID/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
