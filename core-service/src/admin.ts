import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { openDatabaseReadOnly, openExistingDatabaseForAdminWrite } from "./database.js";
import { IdentityService } from "./identity/identity.service.js";
import { executeModelProbe, formatModelProbeResult } from "./model/model.probe.js";
import { loadModelRuntimeConfig } from "./model/runtime-config.js";
import type { IdentityVersionRecord } from "./identity/identity.types.js";

function usage(): string {
  return [
    "桂芬儿 Core 管理工具",
    "",
    "模型连接验收（真实请求，必须明确确认）：",
    "  node dist/src/admin.js model probe --confirm-live-request",
    "  固定发送一条短文本；最多 64 输出 Token；关闭 thinking；不自动重试。",
    "",
    "只读命令：",
    "  node dist/src/admin.js identity list",
    "  node dist/src/admin.js identity show <version>",
    "  node dist/src/admin.js identity diff <from-version> <to-version>",
    "",
    "需明确确认的管理命令：",
    "  node dist/src/admin.js identity submit <version> --confirm-hash <sha256>",
    "  node dist/src/admin.js identity activate <version> --confirm-hash <sha256>",
    "  node dist/src/admin.js identity rollback-draft <archived-version> --confirm-hash <sha256>",
    "",
    "激活仅允许 review 版本，并要求交互式终端二次确认。"
  ].join("\n");
}

function parseVersion(value: string | undefined): number {
  if (!value || !/^[1-9]\d*$/.test(value)) {
    throw new Error("版本号必须是正整数。");
  }
  const version = Number(value);
  if (!Number.isSafeInteger(version)) throw new Error("版本号超出安全整数范围。");
  return version;
}

function parseConfirmedHash(args: string[]): string {
  if (args.length !== 5 || args[3] !== "--confirm-hash" || !/^[a-f0-9]{64}$/.test(args[4] ?? "")) {
    throw new Error("必须提供 --confirm-hash 和完整的 64 位小写 SHA-256。");
  }
  return args[4]!;
}

async function requireInteractiveConfirmation(phrase: string): Promise<void> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error("此操作必须在交互式终端中执行；非交互环境不会自动确认。");
  }

  const terminal = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await terminal.question(`\n若确认，请准确输入「${phrase}」：`);
    if (answer.trim() !== phrase) {
      throw new Error("确认文本不匹配，操作已取消。");
    }
  } finally {
    terminal.close();
  }
}

function formatRecord(record: IdentityVersionRecord): string {
  return [
    `身份版本：v${record.version}`,
    `状态：${record.status}`,
    `变更摘要：${record.changeSummary}`,
    `来源：${record.source}`,
    `创建时间：${record.createdAt}`,
    `激活时间：${record.activatedAt ?? "尚未激活"}`,
    `内容 SHA-256：${record.contentHash}`,
    "",
    "完整人格文档：",
    JSON.stringify(record.document, null, 2)
  ].join("\n");
}

function collectDiff(from: unknown, to: unknown, path = ""): string[] {
  if (JSON.stringify(from) === JSON.stringify(to)) return [];

  const fromObject = typeof from === "object" && from !== null && !Array.isArray(from);
  const toObject = typeof to === "object" && to !== null && !Array.isArray(to);

  if (fromObject && toObject) {
    const left = from as Record<string, unknown>;
    const right = to as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
    return keys.flatMap((key) => collectDiff(left[key], right[key], path ? `${path}.${key}` : key));
  }

  return [`${path || "(root)"}:\n  - ${JSON.stringify(from)}\n  + ${JSON.stringify(to)}`];
}

export function formatIdentityDiff(from: IdentityVersionRecord, to: IdentityVersionRecord): string {
  const changes = collectDiff(from.document, to.document);
  return [
    `人格差异：v${from.version} → v${to.version}`,
    `来源哈希：${from.contentHash}`,
    `目标哈希：${to.contentHash}`,
    "",
    ...(changes.length > 0 ? changes : ["人格文档内容完全一致。"])
  ].join("\n");
}

// Re-check both lifecycle state and the exact reviewed bytes immediately before requesting TTY confirmation.
export function validateActivationTarget(target: IdentityVersionRecord, confirmedHash: string): IdentityVersionRecord {
  if (target.status !== "review") throw new Error("只有 review 状态的版本可以激活。");
  if (!/^[a-f0-9]{64}$/.test(confirmedHash)) {
    throw new Error("必须提供完整的 64 位小写 SHA-256。");
  }
  if (target.contentHash !== confirmedHash) {
    throw new Error("SHA-256 不匹配；版本内容可能不是你刚刚审阅的内容。");
  }
  return target;
}

export async function runAdmin(args: string[]): Promise<void> {
  if (args[0] === "model" && args[1] === "probe") {
    if (args.length !== 3 || args[2] !== "--confirm-live-request") {
      throw new Error("真实模型请求必须显式提供 --confirm-live-request。");
    }
    if (!stdin.isTTY || !stdout.isTTY) {
      throw new Error("真实模型请求必须在交互式终端中执行；非交互环境拒绝发送。");
    }
    const config = loadModelRuntimeConfig();
    if (!config.deepseekApiKey) {
      throw new Error("DEEPSEEK_API_KEY 未配置；未发送任何网络请求。");
    }
    process.stdout.write([
      "即将发送一条真实 DeepSeek 请求：",
      `模型：${config.deepseekModelId}`,
      "内容：这是一条模型连接验收请求。请只回复：桂芬儿 Core 模型连接测试成功。",
      "输出上限：64 Tokens",
      "Thinking：disabled",
      "自动重试：关闭",
      "不会发送人格、历史对话或私人记忆。",
      ""
    ].join("\n"));
    await requireInteractiveConfirmation("SEND ONE TEST REQUEST");
    const result = await executeModelProbe(config);
    process.stdout.write(formatModelProbeResult(result) + "\n");
    return;
  }

  if (args[0] !== "identity") {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }

  const action = args[1];
  const writeActions = new Set(["submit", "activate", "rollback-draft"]);
  const readActions = new Set(["list", "show", "diff"]);
  if (!writeActions.has(action ?? "") && !readActions.has(action ?? "")) {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }

  const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = writeActions.has(action ?? "")
    ? openExistingDatabaseForAdminWrite(databasePath)
    : openDatabaseReadOnly(databasePath);

  try {
    const service = new IdentityService(database);

    if (action === "list" && args.length === 2) {
      const current = service.getCurrent();
      const versions = service.listVersions();
      process.stdout.write(`当前生效版本：${current ? `v${current.version}` : "尚无（人格未激活）"}\n\n`);
      if (versions.length === 0) {
        process.stdout.write("没有身份版本。\n");
        return;
      }
      for (const version of versions) {
        process.stdout.write(
          `v${version.version} | ${version.status} | ${version.changeSummary} | ${version.createdAt}\n`
        );
      }
      return;
    }

    if (action === "show" && args.length === 3) {
      const record = service.getVersion(parseVersion(args[2]));
      if (!record) throw new Error("指定身份版本不存在。");
      process.stdout.write(formatRecord(record) + "\n");
      return;
    }

    if (action === "diff" && args.length === 4) {
      const from = service.getVersion(parseVersion(args[2]));
      const to = service.getVersion(parseVersion(args[3]));
      if (!from || !to) throw new Error("差异比较所需的身份版本不存在。");
      process.stdout.write(formatIdentityDiff(from, to) + "\n");
      return;
    }

    if (action === "submit") {
      const version = parseVersion(args[2]);
      const confirmedHash = parseConfirmedHash(args);
      const target = service.getVersion(version);
      if (!target) throw new Error("指定身份版本不存在。");
      if (target.status !== "draft") throw new Error("只有 draft 状态的版本可以提交审阅。");
      if (target.contentHash !== confirmedHash) throw new Error("SHA-256 不匹配；版本内容可能不是你刚刚审阅的内容。");

      process.stdout.write(formatRecord(target) + "\n");
      await requireInteractiveConfirmation(`SUBMIT v${version}`);
      const reviewed = service.submitForReview(version, "host-admin");
      process.stdout.write(`已提交审阅：v${reviewed.version}，当前状态：${reviewed.status}\n`);
      return;
    }

    if (action === "activate") {
      const version = parseVersion(args[2]);
      const confirmedHash = parseConfirmedHash(args);
      const target = service.getVersion(version);
      if (!target) throw new Error("指定身份版本不存在。");
      validateActivationTarget(target, confirmedHash);

      process.stdout.write(formatRecord(target) + "\\n");
      await requireInteractiveConfirmation(`ACTIVATE v${version}`);
      const activated = service.activate(version, "host-admin");
      const current = service.getCurrent();
      if (activated.status !== "active" || current?.version !== version || current.contentHash !== confirmedHash) {
        throw new Error("激活后状态核验失败；请使用 identity list 检查当前身份，不要重复盲目执行。");
      }
      process.stdout.write(`已激活身份：v${version}，当前状态：${activated.status}\\n`);
      process.stdout.write(`当前生效身份：v${current.version}（SHA-256：${current.contentHash}）\\n`);
      return;
    }

    if (action === "rollback-draft") {
      const sourceVersion = parseVersion(args[2]);
      const confirmedHash = parseConfirmedHash(args);
      const source = service.getVersion(sourceVersion);
      if (!source) throw new Error("指定历史身份版本不存在。");
      if (source.status !== "archived") throw new Error("回退来源必须是 archived 历史版本。");
      if (source.contentHash !== confirmedHash) throw new Error("SHA-256 不匹配；历史版本可能不是你刚刚审阅的内容。");

      process.stdout.write(formatRecord(source) + "\n");
      await requireInteractiveConfirmation(`ROLLBACK v${sourceVersion}`);
      const draft = service.createRollbackDraft(sourceVersion, "host-admin");
      process.stdout.write(`已创建回退草稿：v${draft.version}，状态：${draft.status}\n`);
      process.stdout.write(`新草稿 SHA-256：${draft.contentHash}\n`);
      return;
    }

    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
  } finally {
    database.close();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  runAdmin(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "未知错误";
    process.stderr.write(`Core 管理命令失败：${message}\n`);
    process.exitCode = 1;
  });
}
