import type { ModelCitation, ModelResearchSource } from "./model.types.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

function escapeMarkdown(value: string): string {
  const normalized = value.replace(/[\r\n\t]+/g, " ");
  const markdownCharacters = "\\\\\x60*_{}[]()#+.!<>|";
  return Array.from(normalized, character =>
    markdownCharacters.includes(character) ? "\\" + character : character
  ).join("");
}

function safeCitationUrl(value: string): string | null {
  if (value.length > 2_048) return null;
  try {
    return validatePublicHttpsUrl(value).toString();
  } catch {
    return null;
  }
}

function answerExcerpt(text: string, citation: ModelCitation): string | null {
  if (citation.startIndex === undefined || citation.endIndex === undefined) return null;
  const characters = Array.from(text);
  if (citation.startIndex < 0 || citation.endIndex <= citation.startIndex || citation.endIndex > characters.length) {
    return null;
  }
  return characters.slice(citation.startIndex, citation.endIndex).join("").slice(0, 320);
}

/**
 * Produces a user-visible provenance record from provider-returned annotations and
 * provider-returned search/page metadata. It deliberately does not claim that a
 * search snippet or citation proves the semantic truth of an answer.
 */
export function buildResearchEvidenceAppendix(
  answerText: string,
  citations: readonly ModelCitation[] = [],
  sources: readonly ModelResearchSource[] = []
): string {
  if (citations.length === 0) return "";
  const sourceByUrl = new Map(sources.map(source => [source.url, source]));
  const lines = [
    "",
    "",
    "---",
    "**联网检索记录（来源追踪，不等于独立事实核验）**"
  ];
  let matched = 0;
  for (const citation of citations.slice(0, 8)) {
    const safeUrl = safeCitationUrl(citation.url);
    if (!safeUrl) continue;
    const source = sourceByUrl.get(safeUrl);
    if (source) matched += 1;
    const excerpt = answerExcerpt(answerText, citation);
    if (excerpt) lines.push(`- **对应回答片段：**“${escapeMarkdown(excerpt)}”`);
    const title = source?.title ?? citation.title ?? citation.url;
    lines.push(`  - **来源：** [${escapeMarkdown(title)}](${safeUrl})`);
    if (source) {
      lines.push(`  - **来源记录：** ${source.sourceType === "search" ? "本轮搜索结果" : "本轮打开的网页"}${source.siteName ? ` · ${escapeMarkdown(source.siteName)}` : ""}${source.publishedAt ? ` · 页面日期：${escapeMarkdown(source.publishedAt)}` : ""}`);
      if (source.snippet) {
        lines.push(`  - **搜索摘要（仅线索，非网页全文）：** ${escapeMarkdown(source.snippet)}`);
      } else if (source.sourceType === "page") {
        lines.push("  - 页面正文未由供应商接口返回给 Core；这里只能确认网页标题和日期元数据。");
      }
    } else {
      lines.push("  - 本轮响应包含此引用，但未返回可匹配的搜索结果卡片或网页元数据。");
    }
  }
  lines.push(`- **来源关联：** ${matched}/${Math.min(citations.length, 8)} 条引用匹配到本轮搜索/网页元数据。`);
  lines.push("- **核验边界：** 引用位置由供应商注释提供；搜索摘要不是来源正文，网页阅读正文也未以明文交给 Core。本记录不能证明引用内容支持整条结论。");
  return lines.join("\n");
}
