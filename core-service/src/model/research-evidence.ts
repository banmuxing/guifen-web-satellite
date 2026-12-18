import type { ModelCitation, ModelResearchSource } from "./model.types.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

function escapeMarkdown(value: string): string {
  const normalized = value.replace(/[\\r\\n\\t]+/g, " ");
  const markdownCharacters = "\\\\\\\\x60*_{}[]()#+.!<>|";
  return Array.from(normalized, character =>
    markdownCharacters.includes(character) ? "\\\\" + character : character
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
 * Renders bounded provenance for both citations and every provider-returned source.
 * Matching proves URL provenance only, never semantic support for a claim.
 */
export function buildResearchEvidenceAppendix(
  answerText: string,
  citations: readonly ModelCitation[] = [],
  sources: readonly ModelResearchSource[] = []
): string {
  if (citations.length === 0 && sources.length === 0) return "";
  const sourceByUrl = new Map(sources.map(source => [source.url, source]));
  const citationUrls = new Set(citations.map(item => safeCitationUrl(item.url)).filter((url): url is string => url !== null));
  const lines = [
    "",
    "",
    "---",
    "**联网检索记录（来源追踪，不等于独立事实核验）**",
    "- **检索词：** 供应商响应未提供可审计的完整搜索词；此处不根据回答反推检索词。"
  ];
  let matched = 0;
  let renderedCitations = 0;
  for (const citation of citations.slice(0, 8)) {
    const safeUrl = safeCitationUrl(citation.url);
    if (!safeUrl) continue;
    renderedCitations += 1;
    const source = sourceByUrl.get(safeUrl);
    if (source) matched += 1;
    const excerpt = answerExcerpt(answerText, citation);
    if (excerpt) lines.push(`- **对应回答片段：**“${escapeMarkdown(excerpt)}”`);
    const title = source?.title ?? citation.title ?? citation.url;
    lines.push(`  - **引用来源：** [${escapeMarkdown(title)}](${safeUrl})`);
    if (source) {
      lines.push(`  - **来源关联：** 已匹配本轮${source.sourceType === "search" ? "搜索结果" : "网页打开记录"}`);
    } else {
      lines.push("  - **来源关联：** 本轮未返回可匹配的来源元数据。");
    }
  }
  lines.push(`- **引用元数据匹配：** ${matched}/${renderedCitations} 条有效引用 URL 匹配到本轮来源记录；这不是事实核验通过率。`);
  lines.push("");
  lines.push(`**本轮供应商返回的来源记录（最多展示 12 条，共 ${sources.length} 条）**`);
  for (const source of sources.slice(0, 12)) {
    const safeUrl = safeCitationUrl(source.url);
    if (!safeUrl) continue;
    const title = source.title ?? source.siteName ?? safeUrl;
    lines.push(`- [${escapeMarkdown(title)}](${safeUrl})`);
    lines.push(`  - 类型：${source.sourceType === "search" ? "搜索结果" : "打开网页"}；引用状态：${citationUrls.has(safeUrl) ? "被回答引用" : "未出现在回答引用中"}`);
    if (source.siteName) lines.push(`  - 站点：${escapeMarkdown(source.siteName)}`);
    if (source.publishedAt) lines.push(`  - 供应商日期字段：${escapeMarkdown(source.publishedAt)}（语义未确认，不等同于产品发布日期）`);
    if (source.snippet) lines.push(`  - 搜索摘要（仅线索，非网页全文）：${escapeMarkdown(source.snippet)}`);
    else if (source.sourceType === "page") lines.push("  - 网页正文未以可审计明文返回给 Core；此处只有元数据。");
  }
  lines.push("");
  lines.push("- **核验边界：** 引用位置由供应商注释提供；搜索摘要不是来源正文；供应商日期字段不自动等于产品发布日期；URL 匹配不代表来源内容支持对应结论，也不代表来源彼此独立。");
  return lines.join("\n");
}
