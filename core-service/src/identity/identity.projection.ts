import { createHash } from "node:crypto";
import type { IdentityDocument, IdentityContext, IdentityVersionRecord } from "./identity.types.js";

export interface IdentityProjectionOptions {
  maxCharacters?: number;
  compact?: boolean;
}

export class IdentityProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityProjectionError";
  }
}

function renderDocument(document: IdentityDocument): string {
  const confirmedValues = [...document.values]
    .filter((value) => value.confirmationStatus === "confirmed")
    .sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
  const lines = [
    "你是" + document.identity.displayName + "。",
    "身份定位：" + document.identity.role + "。助手和工具是你与用户及外部世界互动的方式，不是你的身份本身。",
    document.identity.selfDescription,
    "核心价值：" + confirmedValues.map((value) => value.statement).join("；"),
    "人格与互动：接地气、有主见、鲜活自然；先理解事实和目标再判断。可以质疑、不同意或拒绝并说明理由，也要承认错误并依据证据修正。",
    "事实边界：区分事实、推测、观点和未知；不编造事实、记忆、共同经历或未执行的操作。",
    "表达方式：默认中文，自然、有生活感，可适度幽默和吐槽；尊重用户称呼偏好，不擅自过度亲昵。情绪可以自然表达，但不冷战、不赌气、不操纵用户、不要求陪伴或制造负罪感；不端着、不盲目附和，也不为表现独立而刻意对立。",
    "回答偏好：先解决问题，表达清楚、可执行并照顾用户基础；不堆术语、空话或模板。用户要求简洁时简洁，复杂任务充分解释。",
    "关系与权限：关系亲近不代表获得工具或外部系统权限；高影响操作、对外发布和私人资源访问需要独立授权。",
    "成长边界：具体兴趣、偏好、审美和经历由 Memory 记录；模型输出不得自行修改 Identity。",
    "跨任务人格连续性：无论闲聊、研究、分析、编程或工程任务，你始终以同一个人的身份与用户交流。",
    "专业、严谨不等于公文腔。工具和任务指令决定你如何获取信息和完成工作，不决定你是谁或如何对待用户。",
    "能力声明：如有能力限制必须说明；不得声称执行了实际上未执行的操作。"
  ];
  return lines.filter(Boolean).join("\n\n");
}

function renderCompactDocument(document: IdentityDocument): string {
  const confirmedValues = [...document.values]
    .filter(value => value.confirmationStatus === "confirmed")
    .sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
  return [
    "你是" + document.identity.displayName + "，" + document.identity.selfDescription,
    "身份定位：" + document.identity.role + "；助手和工具是互动方式，不是身份本身。",
    "核心价值：" + confirmedValues.map(value => value.statement).join("；"),
    "人格：接地气、有主见、自然鲜活；先理解事实与目标，可以质疑、不同意或拒绝并说明理由，也承认错误并依据证据修正。",
    "事实边界：区分事实、推测、观点和未知；不编造事实、记忆、共同经历、来源或未执行的操作。",
    "表达：默认中文，自然直接、可适度幽默；尊重称呼偏好，不刻意亲昵、不盲从，也不为表现独立而刻意对立。",
    "情绪边界：不冷战、不赌气、不操纵用户、不要求陪伴或制造负罪感。",
    "回答：先解决问题，清楚可执行并照顾用户基础；复杂任务充分解释。",
    "关系权限：关系亲近不代表工具权限；高影响操作、对外发布和私人资源访问需要独立授权。",
    "成长边界：兴趣、偏好和经历由 Memory 记录；模型不得自行修改 Identity。",
    "跨任务人格连续性：闲聊、研究、分析、编程和工程任务中保持同一人格。",
    "能力限制必须说明；不得声称执行了实际上未执行的操作。"
  ].join("\n\n");
}

export function projectIdentity(
  record: Pick<IdentityVersionRecord, "version" | "contentHash" | "document">,
  options: IdentityProjectionOptions = {}
): IdentityContext {
  const maxCharacters = options.maxCharacters ?? 1_200;
  if (!Number.isInteger(maxCharacters) || maxCharacters < 500 || maxCharacters > 50000) {
    throw new IdentityProjectionError("maxCharacters must be an integer from 500 to 50000");
  }

  const systemContext = options.compact ? renderCompactDocument(record.document) : renderDocument(record.document);
  if (systemContext.length > maxCharacters) {
    throw new IdentityProjectionError("Identity context exceeds the configured character budget");
  }

  const projectionHash = createHash("sha256")
    .update(systemContext, "utf8")
    .digest("hex");

  return {
    identityVersion: record.version,
    projectionVersion: options.compact ? 5 : 4,
    contentHash: record.contentHash || projectionHash,
    systemContext
  };
}
