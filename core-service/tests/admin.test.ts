import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatIdentityDiff, formatMemoryAggregate, memoryContentHash, validateActivationTarget, validateMemoryContentHash } from "../src/admin.js";
import type { IdentityVersionRecord } from "../src/identity/identity.types.js";
import type { MemoryAggregate } from "../src/memory/memory.types.js";

function record(version: number, displayName: string): IdentityVersionRecord {
  return {
    id: `identity-${version}`,
    version,
    status: "draft",
    document: {
      schemaVersion: 1,
      identity: {
        displayName,
        role: "智能体",
        selfDescription: "一个持续成长的助手。",
        responsibilityBoundaries: ["核心身份由 Core 管理。"]
      },
      values: [],
      personality: {
        traits: ["接地气"],
        interactionPrinciples: ["诚实"],
        uncertaintyPolicy: ["说明不确定性"],
        emotionalExpression: ["自然表达情绪"],
        disagreementPolicy: ["有理有据地提出不同意见"]
      },
      expression: {
        defaultLanguage: "中文",
        tone: ["自然"],
        addressRules: ["尊重用户"],
        responsePreferences: ["清晰"],
        avoidances: ["不编造事实"]
      },
      relationshipFrame: {
        description: "长期合作关系",
        boundaries: ["关系不等于授权"]
      },
      capabilityDisclosure: {
        mustDiscloseLimitations: true,
        mustNotClaimUnperformedActions: true
      }
    },
    contentHash: `hash-${version}`,
    changeSummary: "测试版本",
    source: "test",
    createdAt: "2026-12-15T00:00:00.000Z",
    activatedAt: null
  };
}

describe("Identity admin CLI formatting", () => {
  it("shows a stable field-level diff between identity documents", () => {
    const output = formatIdentityDiff(record(1, "桂芬儿"), record(2, "桂芬儿 Core"));
    assert.match(output, /v1 → v2/);
    assert.match(output, /identity\.displayName/);
    assert.match(output, /桂芬儿 Core/);
    assert.match(output, /hash-1/);
    assert.match(output, /hash-2/);
  });

  it("reports when identity documents are identical", () => {
    const first = record(1, "桂芬儿");
    const second = { ...first, version: 2, contentHash: "hash-2" };
    const output = formatIdentityDiff(first, second);
    assert.match(output, /人格文档内容完全一致/);
  });
});

describe("Identity activation CLI guard", () => {
  it("accepts only a review version whose full SHA-256 matches", () => {
    const target = { ...record(1, "桂芬儿"), status: "review" as const, contentHash: "a".repeat(64) };
    assert.equal(validateActivationTarget(target, "a".repeat(64)), target);
  });

  it("rejects versions that are not in review", () => {
    const target = { ...record(1, "桂芬儿"), status: "draft" as const, contentHash: "a".repeat(64) };
    assert.throws(() => validateActivationTarget(target, "a".repeat(64)), /只有 review 状态/);
  });

  it("rejects a mismatched hash", () => {
    const target = { ...record(1, "桂芬儿"), status: "review" as const, contentHash: "a".repeat(64) };
    assert.throws(() => validateActivationTarget(target, "b".repeat(64)), /SHA-256 不匹配/);
  });

  it("rejects malformed or incomplete hashes", () => {
    const target = { ...record(1, "桂芬儿"), status: "review" as const, contentHash: "a".repeat(64) };
    assert.throws(() => validateActivationTarget(target, "abc"), /完整的 64 位小写 SHA-256/);
    assert.throws(() => validateActivationTarget(target, "A".repeat(64)), /完整的 64 位小写 SHA-256/);
  });
});


function memoryAggregate(sensitivity: "ordinary" | "personal" | "sensitive" = "ordinary"): MemoryAggregate {
  return {
    item: {
      id: "memory-a",
      principalId: "principal-a",
      memoryType: "preference",
      status: "active",
      sensitivity,
      sensitiveSaveAuthorized: false,
      currentVersionId: "version-a",
      validFrom: null,
      validUntil: null,
      createdAt: "2026-12-15T00:00:00.000Z",
      updatedAt: "2026-12-15T00:00:00.000Z",
      lastVerifiedAt: null,
      expiresAt: null,
      supersedesMemoryId: null
    },
    currentVersion: {
      id: "version-a",
      principalId: "principal-a",
      memoryId: "memory-a",
      versionNo: 1,
      content: "用户偏好中文交流。",
      confirmationState: "user_confirmed",
      confidence: 1,
      importance: 80,
      changeReason: "explicit",
      actorType: "user",
      actorId: "host-admin",
      recordedAt: "2026-12-15T00:00:00.000Z"
    },
    sources: []
  };
}

describe("Memory admin CLI safeguards", () => {
  it("computes and validates exact SHA-256 content confirmations", () => {
    const hash = memoryContentHash("hello");
    assert.equal(hash, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    assert.doesNotThrow(() => validateMemoryContentHash("hello", hash));
    assert.throws(() => validateMemoryContentHash("hello", "b".repeat(64)), /SHA-256 不匹配/);
    assert.throws(() => validateMemoryContentHash("hello", "abc"), /完整的 64 位小写 SHA-256/);
  });

  it("formats ordinary memory with source metadata and hides sensitive content", () => {
    const ordinary = formatMemoryAggregate(memoryAggregate("ordinary"));
    assert.match(ordinary, /用户偏好中文交流/);
    assert.match(ordinary, /当前版本 SHA-256/);
    const sensitive = formatMemoryAggregate(memoryAggregate("sensitive"));
    assert.doesNotMatch(sensitive, /用户偏好中文交流/);
    assert.match(sensitive, /敏感内容已隐藏/);
    assert.match(sensitive, /敏感内容哈希已隐藏/);
    assert.doesNotMatch(sensitive, new RegExp(memoryContentHash("用户偏好中文交流。")));
  });
});
