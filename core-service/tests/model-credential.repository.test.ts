import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { ModelCredentialRepository } from "../src/model/model-credential.repository.js";

const masterKey = Buffer.from("0123456789abcdef0123456789abcdef", "utf8");

test("migration v14 creates provider credential and secret-free audit tables", () => {
  const database = openDatabase(":memory:");
  try {
    const version = database.prepare(
      "SELECT version FROM schema_migrations WHERE version = 14"
    ).get() as { version: number };
    assert.equal(version.version, 14);
    for (const table of ["model_provider_configs", "model_credentials", "model_credential_audits"]) {
      const found = database.prepare(
        "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?"
      ).get(table) as { found: number } | undefined;
      assert.equal(found?.found, 1);
    }
  } finally {
    database.close();
  }
});

test("stores provider credentials encrypted and returns only non-secret status", () => {
  const database = openDatabase(":memory:");
  try {
    const repository = new ModelCredentialRepository(database, masterKey);
    const status = repository.saveProviderSecret("deepseek", "test-provider-secret", "lan-admin");
    assert.deepEqual(status, {
      providerId: "deepseek",
      displayName: "DeepSeek",
      configured: true,
      credentialAccessible: true,
      credentialCreatedAt: status.credentialCreatedAt,
      credentialUpdatedAt: status.credentialUpdatedAt
    });
    assert.equal(repository.getProviderSecret("deepseek"), "test-provider-secret");
    const openaiStatus = repository.saveProviderSecret("openai", "openai-test-secret", "lan-admin");
    assert.equal(openaiStatus.providerId, "openai");
    assert.equal(repository.getProviderSecret("openai"), "openai-test-secret");
    const geminiStatus = repository.saveProviderSecret("gemini", "gemini-test-secret", "lan-admin");
    assert.equal(geminiStatus.providerId, "gemini");
    assert.equal(repository.getProviderSecret("gemini"), "gemini-test-secret");
    const row = database.prepare("SELECT * FROM model_credentials").get() as Record<string, unknown>;
    assert.equal(JSON.stringify(row).includes("test-provider-secret"), false);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_credential_audits").get()
      && (database.prepare("SELECT COUNT(*) AS count FROM model_credential_audits").get() as { count: number }).count, 3);
  } finally {
    database.close();
  }
});

test("replaces a provider secret atomically and records metadata without secret material", () => {
  const database = openDatabase(":memory:");
  try {
    const repository = new ModelCredentialRepository(database, masterKey);
    repository.saveProviderSecret("deepseek", "first-secret", "lan-admin");
    repository.saveProviderSecret("deepseek", "second-secret", "lan-admin");
    assert.equal(repository.getProviderSecret("deepseek"), "second-secret");
    const actions = database.prepare(
      "SELECT action FROM model_credential_audits ORDER BY rowid"
    ).all() as Array<{ action: string }>;
    assert.deepEqual(actions.map(row => row.action), ["created", "replaced"]);
    const auditText = JSON.stringify(database.prepare("SELECT * FROM model_credential_audits").all());
    assert.equal(auditText.includes("first-secret"), false);
    assert.equal(auditText.includes("second-secret"), false);
  } finally {
    database.close();
  }
});

test("deletes encrypted credentials but retains a secret-free audit trail", () => {
  const database = openDatabase(":memory:");
  try {
    const repository = new ModelCredentialRepository(database, masterKey);
    repository.saveProviderSecret("deepseek", "to-be-deleted", "lan-admin");
    assert.equal(repository.deleteProviderSecret("deepseek", "lan-admin"), true);
    assert.equal(repository.deleteProviderSecret("deepseek", "lan-admin"), false);
    assert.equal(repository.getProviderSecret("deepseek"), null);
    const row = database.prepare("SELECT action FROM model_credential_audits ORDER BY rowid DESC LIMIT 1")
      .get() as { action: string };
    assert.equal(row.action, "deleted");
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM model_credentials").get() as { count: number }).count, 0);
  } finally {
    database.close();
  }
});

test("fails closed for unsupported providers, invalid actors and wrong master keys", () => {
  const database = openDatabase(":memory:");
  try {
    const repository = new ModelCredentialRepository(database, masterKey);
    assert.throws(() => repository.saveProviderSecret("unknown", "secret", "lan-admin"),
      /CORE_MODEL_PROVIDER_UNSUPPORTED/);
    assert.throws(() => repository.saveProviderSecret("deepseek", "secret", ""),
      /CORE_MODEL_CREDENTIAL_ACTOR_INVALID/);
    repository.saveProviderSecret("deepseek", "secret", "lan-admin");
    const wrongKeyRepository = new ModelCredentialRepository(database, Buffer.alloc(32, 9));
    assert.throws(() => wrongKeyRepository.getProviderSecret("deepseek"),
      /CORE_PROVIDER_SECRET_DECRYPTION_FAILED/);
  } finally {
    database.close();
  }
});
