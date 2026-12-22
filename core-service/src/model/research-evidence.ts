import type { ModelCitation, ModelResearchSource } from "./model.types.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

function escapeMarkdown(value: string): string {
  const markdown = new Set(["\\", String.fromCharCode(96), "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", ".", "!", "<", ">", "|"]);
  return Array.from(value, character => markdown.has(character) ? "\\" + character : character)
    .join("")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 180);
}

function safeCitationUrl(value: string): string | null {
  if (value.length > 2_048) return null;
  try {
    return validatePublicHttpsUrl(value).toString();
  } catch {
    return null;
  }
}

/**
 * Keep provider citation metadata useful to the user without turning it into an
 * audit dump. Detailed provenance remains in the Research execution/audit tables.
 */
export function buildResearchEvidenceAppendix(
  _answerText: string,
  citations: readonly ModelCitation[] = [],
  sources: readonly ModelResearchSource[] = []
): string {
  const entries = new Map<string, string>();
  for (const citation of citations.slice(0, 12)) {
    const url = safeCitationUrl(citation.url);
    if (!url) continue;
    const source = sources.find(item => item.url === url);
    entries.set(url, citation.title ?? source?.title ?? source?.siteName ?? url);
  }
  if (entries.size === 0) {
    for (const source of sources.filter(item => item.sourceType === "page").slice(0, 8)) {
      const url = safeCitationUrl(source.url);
      if (!url) continue;
      entries.set(url, source.title ?? source.siteName ?? url);
    }
  }
  if (entries.size === 0) return "";
  return [
    "",
    "",
    "---",
    "**参考来源**",
    ...[...entries].slice(0, 8).map(([url, title]) =>
      "- [" + escapeMarkdown(title) + "](" + url + ")"
    )
  ].join("\n");
}
