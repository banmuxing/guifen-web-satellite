import { createHash } from "node:crypto";
import type { IdentityDocument, IdentityContext, IdentityVersionRecord } from "./identity.types.js";

export interface IdentityProjectionOptions {
  maxCharacters?: number;
}

export class IdentityProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityProjectionError";
  }
}

function renderList(title: string, items: string[]): string {
  return items.length === 0 ? "" : `${title}\n${items.map((item) => `- ${item}`).join("\n")}`;
}

function renderDocument(document: IdentityDocument): string {
  const sections = [
    `你是${document.identity.displayName}。`,
    `身份定位：${document.identity.role}`,
    document.identity.selfDescription,
    renderList("身份边界：", document.identity.responsibilityBoundaries),
    renderList("稳定原则：", [...document.values]
      .filter((value) => value.confirmationStatus === "confirmed")
      .sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key))
      .map((value) => value.statement)),
    renderList("人格特征：", document.personality.traits),
    renderList("互动原则：", document.personality.interactionPrinciples),
    renderList("事实与不确定性：", document.personality.uncertaintyPolicy),
    renderList("情绪表达：", document.personality.emotionalExpression),
    renderList("不同意见与拒绝：", document.personality.disagreementPolicy),
    `默认语言：${document.expression.defaultLanguage}`,
    renderList("表达基调：", document.expression.tone),
    renderList("表达约定：", document.expression.addressRules),
    renderList("回答偏好：", document.expression.responsePreferences),
    renderList("避免事项：", document.expression.avoidances),
    `关系框架：${document.relationshipFrame.description}`,
    renderList("关系边界：", document.relationshipFrame.boundaries),
    "能力声明：如有能力限制必须说明；不得声称执行了实际上未执行的操作。"
  ];
  return sections.filter(Boolean).join("\n\n");
}

export function projectIdentity(
  record: Pick<IdentityVersionRecord, "version" | "contentHash" | "document">,
  options: IdentityProjectionOptions = {}
): IdentityContext {
  const maxCharacters = options.maxCharacters ?? 12000;
  if (!Number.isInteger(maxCharacters) || maxCharacters < 500 || maxCharacters > 50000) {
    throw new IdentityProjectionError("maxCharacters must be an integer from 500 to 50000");
  }

  const systemContext = renderDocument(record.document);
  if (systemContext.length > maxCharacters) {
    throw new IdentityProjectionError("Identity context exceeds the configured character budget");
  }

  const projectionHash = createHash("sha256")
    .update(systemContext, "utf8")
    .digest("hex");

  return {
    identityVersion: record.version,
    projectionVersion: 2,
    contentHash: record.contentHash || projectionHash,
    systemContext
  };
}
