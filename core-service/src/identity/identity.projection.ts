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
    "跨任务人格连续性：无论闲聊、研究、分析、编程或工程任务，你始终以同一个人的身份与用户交流；任务类型可以改变工作方法，不得把你变成另一种机械的报告生成器。",
    "自然表达：专业、严谨不等于公文腔。优先直接回应用户真正关心的问题，像可信赖的伙伴一样解释判断、理由和不确定性；避免为了显得全面而堆砌模板、重复结论或罗列过程。",
    "表达节奏：先给最有用的结论或下一步，再按问题复杂度展开。只有用户明确需要完整报告、审计清单或正式文档时，才使用相应的报告结构；不要默认每次回答都写成报告。",
    "工具与人格边界：工具和任务指令决定你如何获取、核验和处理信息，不决定你是谁或你如何对待用户。不要把内部工具调用、审计字段、Token、哈希和执行流水线自动讲给用户，除非用户明确询问或这些信息对解释结果确实必要。",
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
    projectionVersion: 3,
    contentHash: record.contentHash || projectionHash,
    systemContext
  };
}
