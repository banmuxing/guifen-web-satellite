import { createHash } from "node:crypto";
import { requestPublicHttps, type PublicHttpOptions, type PublicHttpResponse } from "./public-http.js";

const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 1_000_000;
const MAX_PAGE_TEXT_CHARACTERS = 96_000;
const MAX_HTML_CANDIDATES = 256;
const MAX_HTML_CANDIDATE_TEXT_CHARACTERS = 112_000;
const PAGE_TIMEOUT_MS = 8_000;

export interface PublicPageSourceEvidence {
  readonly url: string;
  readonly role: "primary-page" | "linked-content";
  readonly extractedCharacters: number;
  readonly extractedUtf8Bytes: number;
  readonly extractedSha256: string;
  readonly deliveredStartCharacter: number | null;
  readonly deliveredEndCharacter: number | null;
  readonly deliveredSha256: string | null;
}

export interface PublicPageRedirect {
  readonly statusCode: number;
  readonly from: string;
  readonly to: string;
}

export interface PublicPage {
  /** URL supplied to read_public_page before any HTTP redirect. */
  readonly requestedUrl?: string;
  /** Final URL whose HTTP response supplied the primary page body. */
  readonly url: string;
  /** Every followed HTTP redirect, in request order. */
  readonly redirects?: readonly PublicPageRedirect[];
  readonly title: string | null;
  readonly contentType: string;
  readonly rawContentType: string;
  readonly sourceType: "html" | "markdown" | "text";
  readonly statusCode?: number;
  readonly responseBytes: number;
  readonly candidateCharacters: {
    readonly main: number;
    readonly article: number;
    readonly document: number;
  };
  readonly text: string;
  readonly contentCharacters: number;
  readonly contentTruncated: boolean;
  readonly contentQuality?: "substantive" | "limited";
  readonly contentQualityReasons?: readonly string[];
  readonly sourceEvidence?: readonly PublicPageSourceEvidence[];
  readonly extractionMethod: "main" | "article" | "content" | "document" | "linked-content";
  readonly linkedContentSource?: {
    readonly url: string;
    readonly requestedUrl?: string;
    readonly redirects?: readonly PublicPageRedirect[];
    readonly discoveryMethod: "explicit-link" | "official-image-path";
    readonly title: string | null;
    readonly statusCode: number;
    readonly contentType: string;
    readonly responseBytes: number;
    readonly contentCharacters: number;
    readonly contentTruncated: boolean;
    readonly contentSha256?: string;
    readonly fetchedAt: string;
  };
  readonly fetchedAt: string;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const EXCLUDED_TAGS = new Set(["nav", "header", "footer", "aside", "script", "style", "noscript", "svg", "iframe", "form", "head", "title", "template"]);

function decodeHtmlText(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const number = Number(code);
      return Number.isSafeInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => {
      const number = Number.parseInt(code, 16);
      return Number.isSafeInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : " ";
    });
}

function isNonContentContainer(tag: string, attributes: string): boolean {
  if (EXCLUDED_TAGS.has(tag.toLowerCase())) return true;
  const role = attributes.match(/\brole\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  const label = attributes.match(/\baria-label\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  const id = attributes.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  const className = attributes.match(/\bclass\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  const identity = (id + " " + className + " " + label).toLowerCase();
  // Match the actual boolean hidden attribute and known visually-hidden utility
  // classes. A broad /\bhidden\b/ check also matches unrelated metadata such
  // as data-state="not-hidden", which can hide an entire GitHub content subtree.
  const hasHiddenAttribute = /(?:^|\s)hidden(?:\s|=|$)/i.test(attributes);
  const hasVisuallyHiddenClass = /(?:^|\s)(?:visually-hidden|sr-only|d-none|hidden)(?:\s|$)/i.test(className);
  if (hasHiddenAttribute || hasVisuallyHiddenClass || /\baria-hidden\s*=\s*["']true["']/i.test(attributes)) return true;
  if (role.toLowerCase() === "navigation") return true;
  if (role.toLowerCase() === "menu" || role.toLowerCase() === "menubar" || role.toLowerCase() === "tablist") return true;
  return /global[-_ ]?nav|repository[-_ ]?(?:nav|navigation)|side[-_ ]?bar|sidebar|breadcrumb|app[-_ ]?header|site[-_ ]?header|site[-_ ]?footer|underline[-_ ]?nav|flash[-_ ]?container|(?:^|[-_ ])(?:nav|navbar|navigation|menu|header|footer|toolbar|topbar|pagination|social|share)(?:$|[-_ ])/.test(identity);
}

function visibleHtmlText(fragment: string): string {
  const tokens = /<!--[\s\S]*?-->|<![^>]*>|<\/?([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  const stack: Array<{ tag: string; excluded: boolean }> = [];
  let excludedDepth = 0;
  let cursor = 0;
  let output = "";
  const blockTags = new Set(["article", "section", "div", "p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "br", "pre"]);
  for (let match = tokens.exec(fragment); match; match = tokens.exec(fragment)) {
    if (excludedDepth === 0) output += fragment.slice(cursor, match.index);
    cursor = tokens.lastIndex;
    const token = match[0];
    if (token.startsWith("<!--") || token.startsWith("<!")) continue;
    const tag = (match[1] ?? "").toLowerCase();
    if (!tag) continue;
    const closing = token.startsWith("</");
    if (closing) {
      let index = stack.length - 1;
      while (index >= 0 && stack[index]?.tag !== tag) index -= 1;
      if (index >= 0) {
        for (let pop = stack.length - 1; pop >= index; pop -= 1) {
          if (stack[pop]?.excluded) excludedDepth -= 1;
          stack.pop();
        }
      }
      if (excludedDepth === 0 && blockTags.has(tag)) output += "\n";
      continue;
    }
    const parentExcluded = excludedDepth > 0;
    const excluded = parentExcluded || isNonContentContainer(tag, match[2] ?? "");
    if (excluded) excludedDepth += 1;
    if (excludedDepth === 0 && blockTags.has(tag)) output += "\n";
    if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(token)) stack.push({ tag, excluded });
    else if (excluded) excludedDepth -= 1;
  }
  if (excludedDepth === 0) output += fragment.slice(cursor);
  return decodeHtmlText(output)
    .replace(/[\t\r ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function markdownDocumentTitle(markdown: string): string | null {
  const heading = markdown.match(/^ {0,3}#\s+(.+?)\s*#*\s*$/m);
  return heading?.[1]?.trim().slice(0, 240) || null;
}

export interface HtmlTextExtraction {
  readonly title: string | null;
  readonly text: string;
  readonly extractionMethod: "main" | "article" | "content" | "document";
  readonly candidateCharacters: {
    readonly main: number;
    readonly article: number;
    readonly document: number;
  };
}

interface HtmlTreeNode {
  readonly tag: string;
  readonly attributes: string;
  readonly children: Array<HtmlTreeNode | string>;
}

interface HtmlTextMetrics {
  readonly text: string;
  readonly linkCharacters: number;
  readonly totalCharacters: number;
  readonly paragraphCount: number;
}

const HTML_BLOCK_TAGS = new Set([
  "address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption",
  "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "li", "main", "ol",
  "p", "pre", "section", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul"
]);

function parseHtmlTree(html: string): HtmlTreeNode {
  const root: HtmlTreeNode = { tag: "#document", attributes: "", children: [] };
  const stack: HtmlTreeNode[] = [root];
  const tokens = /<!--[\s\S]*?-->|<![^>]*>|<\/?([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  const autoClose = new Set(["p", "li", "dt", "dd", "tr", "td", "th", "option"]);
  let cursor = 0;
  for (let match = tokens.exec(html); match; match = tokens.exec(html)) {
    const parent = stack[stack.length - 1] ?? root;
    if (match.index > cursor) parent.children.push(html.slice(cursor, match.index));
    cursor = tokens.lastIndex;
    const token = match[0];
    if (token.startsWith("<!--") || token.startsWith("<!")) continue;
    const tag = (match[1] ?? "").toLowerCase();
    if (!tag) continue;
    if (token.startsWith("</")) {
      let index = stack.length - 1;
      while (index > 0 && stack[index]?.tag !== tag) index -= 1;
      if (index > 0) stack.length = index;
      continue;
    }
    if (autoClose.has(tag) && stack[stack.length - 1]?.tag === tag) stack.pop();
    const node: HtmlTreeNode = {
      tag,
      attributes: match[2] ?? "",
      children: []
    };
    (stack[stack.length - 1] ?? root).children.push(node);
    if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(token) && stack.length < 256) stack.push(node);
  }
  const parent = stack[stack.length - 1] ?? root;
  if (cursor < html.length) parent.children.push(html.slice(cursor));
  return root;
}

function normalizeHtmlText(value: string): string {
  return decodeHtmlText(value)
    .replace(/[\t\r ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function measureHtmlNode(root: HtmlTreeNode): HtmlTextMetrics {
  let text = "";
  let totalCharacters = 0;
  let linkCharacters = 0;
  let paragraphCount = 0;
  const append = (value: string, inLink: boolean): void => {
    totalCharacters += value.length;
    if (inLink) linkCharacters += value.length;
    const remaining = MAX_HTML_CANDIDATE_TEXT_CHARACTERS - text.length;
    if (remaining > 0) text += value.slice(0, remaining);
  };
  const visit = (node: HtmlTreeNode, insideLink = false): void => {
    if (node.tag !== "#document" && isNonContentContainer(node.tag, node.attributes)) return;
    const link = insideLink || node.tag === "a";
    if (node.tag === "p") paragraphCount += 1;
    const block = HTML_BLOCK_TAGS.has(node.tag);
    if (block) append("\n", false);
    for (const child of node.children) {
      if (typeof child === "string") append(child, link);
      else visit(child, link);
    }
    if (block) append("\n", false);
  };
  visit(root);
  return {
    text: normalizeHtmlText(text),
    linkCharacters,
    totalCharacters,
    paragraphCount
  };
}


function extractStructuredHtmlText(html: string): string {
  const values: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value !== "string" || value.length < 80) return;
    const decoded = decodeHtmlText(value);
    const looksLikeHtml = /<\/?[a-z][\s>]/i.test(decoded);
    const normalized = looksLikeHtml ? visibleHtmlText(decoded) : normalizeHtmlText(decoded);
    if (normalized.length < 80 || seen.has(normalized)) return;
    seen.add(normalized);
    values.push(normalized);
  };

  const wantedKey = /^(?:description|description_html|descriptionhtml|full_description|long_description|readme|readme_content|readme_html|readmehtml|overview|documentation|markdown|body|body_html|bodyhtml|release_notes|releasenotes)$/i;
  const visit = (value: unknown, key: string, depth: number, budget: { nodes: number }): void => {
    if (depth > 12 || budget.nodes >= 20_000 || values.join("").length >= MAX_HTML_CANDIDATE_TEXT_CHARACTERS) return;
    budget.nodes += 1;
    if (typeof value === "string") {
      if (wantedKey.test(key)) add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 2_000)) visit(item, key, depth + 1, budget);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      visit(childValue, childKey, depth + 1, budget);
    }
  };

  const scripts = html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi);
  let inspectedScripts = 0;
  for (const match of scripts) {
    if (inspectedScripts >= 24) break;
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    const type = attributes.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    const id = attributes.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    const isStructuredScript = type === "application/ld+json" ||
      type === "application/json" ||
      /(?:next|initial|apollo|state|page|data|payload)/.test(id);
    if (!isStructuredScript || body.length > 750_000) continue;
    inspectedScripts += 1;
    const firstObject = body.indexOf("{");
    const lastObject = body.lastIndexOf("}");
    const firstArray = body.indexOf("[");
    const lastArray = body.lastIndexOf("]");
    const start = firstObject >= 0 && (firstArray < 0 || firstObject < firstArray) ? firstObject : firstArray;
    const end = start === firstObject ? lastObject : lastArray;
    if (start < 0 || end <= start) continue;
    try {
      const parsed: unknown = JSON.parse(body.slice(start, end + 1));
      visit(parsed, "", 0, { nodes: 0 });
    } catch {
      // Embedded application state is untrusted input. Ignore malformed JSON.
    }
  }

  for (const match of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attributes = match[1] ?? "";
    const key = attributes.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    if (!["description", "og:description", "twitter:description"].includes(key)) continue;
    const content = attributes.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    add(content?.[1] ?? content?.[2] ?? content?.[3] ?? "");
  }

  return values.sort((left, right) => right.length - left.length)
    .join("\n\n")
    .slice(0, MAX_HTML_CANDIDATE_TEXT_CHARACTERS);
}

function htmlContentQuality(value: string): { quality: "substantive" | "limited"; reasons: string[] } {
  const text = normalizeHtmlText(value);
  const paragraphs = text.split(/\n{1,2}/).map(part => part.trim()).filter(part => part.length >= 35).length;
  const headings = (text.match(/^#{1,6}\s|^[^\n]{1,100}\n[-=]{3,}$/gm) ?? []).length;
  const codeBlocks = /<code|<pre/i.test(value);
  const reasons: string[] = [];
  if (text.length < 900) reasons.push("short_body");
  if (paragraphs < 5 && headings === 0 && !codeBlocks) reasons.push("few_structural_sections");
  return { quality: reasons.length > 0 ? "limited" : "substantive", reasons };
}

function isSubstantiveHtmlText(value: string): boolean {
  const text = normalizeHtmlText(value);
  if (text.length < 120) return false;
  const words = text.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0;
  const cjkCharacters = text.match(/[\u3400-\u9fff]/gu) ?? [];
  const cjkDiversity = new Set(cjkCharacters).size;
  const substantiveCjk = cjkCharacters.length >= 120 && cjkDiversity >= 20;
  const sentences = text.match(/[.!?。！？](?:["')\]]*)?(?=\s|$)/gu)?.length ?? 0;
  return (text.length >= 420 && (words >= 35 || substantiveCjk)) ||
    (text.length >= 180 && (words >= 22 || (cjkCharacters.length >= 60 && cjkDiversity >= 20)) && sentences >= 2);
}

function candidateIdentity(node: HtmlTreeNode): string {
  const values = [
    node.attributes.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1] ?? "",
    node.attributes.match(/\bclass\s*=\s*["']([^"']+)["']/i)?.[1] ?? "",
    node.attributes.match(/\brole\s*=\s*["']([^"']+)["']/i)?.[1] ?? "",
    node.attributes.match(/\baria-label\s*=\s*["']([^"']+)["']/i)?.[1] ?? ""
  ];
  return values.join(" ").toLowerCase();
}

function scoreContentCandidate(node: HtmlTreeNode, metrics: HtmlTextMetrics): number {
  const identity = candidateIdentity(node);
  const positive = /content|article|post|entry|readme|markdown|tutorial|documentation|doc[-_ ]?body|main[-_ ]?text|text[-_ ]?body|detail/.test(identity);
  const negative = /nav|menu|sidebar|breadcrumb|header|footer|toolbar|topbar|bottom|toc|table[-_ ]?of[-_ ]?contents|comment|related|recommend|share|pagination|advert|banner|widget|catalog|search|float|aside/.test(identity);
  const lengthScore = Math.min(metrics.text.length, 8_000) / 200;
  const linkDensity = metrics.linkCharacters / Math.max(1, metrics.totalCharacters);
  const words = metrics.text.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  const uniqueWordRatio = new Set(words.map(word => word.toLowerCase())).size / Math.max(1, words.length);
  const sentenceCount = metrics.text.match(/[.!?。！？]/gu)?.length ?? 0;
  let score = lengthScore + Math.min(metrics.paragraphCount, 20) * 0.75 +
    Math.min(words.length, 200) * 0.12 + Math.min(sentenceCount, 24) * 1.4 + uniqueWordRatio * 8;
  if (node.tag === "main") score += 100;
  else if (node.tag === "article") score += 90;
  else if (node.tag === "section") score += 7;
  if (/\brole\s*=\s*["']main["']/i.test(node.attributes)) score += 100;
  if (positive) score += 30;
  if (negative) score -= 70;
  score -= Math.min(1, linkDensity) * 75;
  if (linkDensity > 0.35) score -= 25;
  if (metrics.text.length < 900 && metrics.paragraphCount < 5 && sentenceCount < 4) score -= 24;
  if (uniqueWordRatio < 0.35 && words.length > 30) score -= 20;
  if (metrics.text.length < 120) score -= 18;
  if (node.tag === "div" && metrics.text.length < 250) score -= 5;
  return score;
}

export function htmlToText(html: string): HtmlTextExtraction {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
  // Remove comments and raw-text blocks before tokenizing. This prevents strings
  // such as "</body>" inside embedded JSON or JavaScript from corrupting the tree.
  // No script is executed and no remote resource is loaded.
  const structuralHtml = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
  const tree = parseHtmlTree(structuralHtml);
  const documentMetrics = measureHtmlNode(tree);
  // Independent streaming fallback for malformed/irregular HTML trees. It does
  // not execute scripts or load resources, and is used only when the tree parser
  // finds no document text. The same substantive-content gate still applies.
  const fallbackText = documentMetrics.text.length === 0 ? visibleHtmlText(structuralHtml) : "";
  const candidates: HtmlTreeNode[] = [];
  const pending = [...tree.children].reverse();
  while (pending.length > 0 && candidates.length < MAX_HTML_CANDIDATES) {
    const item = pending.pop();
    if (!item || typeof item === "string" || isNonContentContainer(item.tag, item.attributes)) continue;
    if (["main", "article", "section", "div"].includes(item.tag)) candidates.push(item);
    for (let index = item.children.length - 1; index >= 0; index -= 1) {
      const child = item.children[index];
      if (child && typeof child !== "string") pending.push(child);
    }
  }
  let selected: { node: HtmlTreeNode; metrics: HtmlTextMetrics; score: number } | null = null;
  let mainCharacters = 0;
  let articleCharacters = 0;
  for (const candidate of candidates) {
    const metrics = measureHtmlNode(candidate);
    if (candidate.tag === "main" || /\brole\s*=\s*["']main["']/i.test(candidate.attributes)) {
      mainCharacters = Math.max(mainCharacters, metrics.text.length);
    }
    if (candidate.tag === "article") articleCharacters = Math.max(articleCharacters, metrics.text.length);
    if (!metrics.text) continue;
    const score = scoreContentCandidate(candidate, metrics);
    if (!selected || score > selected.score) selected = { node: candidate, metrics, score };
  }
  const selectedCandidate = selected !== null && selected.score > -5 ? selected : null;
  const documentCandidate = selectedCandidate?.metrics.text ?? (documentMetrics.text || fallbackText);
  const structuredText = extractStructuredHtmlText(html);
  const documentIsSubstantive = isSubstantiveHtmlText(documentCandidate);
  const structuredIsSubstantive = isSubstantiveHtmlText(structuredText);
  const useStructured = !documentIsSubstantive && structuredIsSubstantive;
  const chosenText = documentIsSubstantive
    ? documentCandidate
    : structuredIsSubstantive ? structuredText
      : documentCandidate.length >= structuredText.length ? documentCandidate : structuredText;
  const method: HtmlTextExtraction["extractionMethod"] = useStructured
    ? "content"
    : selectedCandidate === null
      ? "document"
      : selectedCandidate.node.tag === "main" || /\brole\s*=\s*["']main["']/i.test(selectedCandidate.node.attributes)
        ? "main"
        : selectedCandidate.node.tag === "article" ? "article" : "content";
  return {
    title: title ? decodeHtmlText(title).replace(/\s+/g, " ").trim().slice(0, 240) || null : null,
    text: chosenText,
    extractionMethod: method,
    candidateCharacters: {
      main: mainCharacters,
      article: articleCharacters,
      document: Math.max(documentMetrics.text.length, fallbackText.length, structuredText.length)
    }
  };
}

export function isNavigationOnlyText(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/[.!:：|·•]+/g, " ")
    .trim();
  // GitHub can return HTTP 200 with only its accessibility skip-link when
  // the client-rendered repository content is absent from the HTML response.
  return normalized === "skip to content" ||
    normalized === "jump to content" ||
    normalized === "skip to main content";
}

function isGitHubNavigationShell(url: string, text: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.hostname.toLowerCase() !== "github.com" ||
      parsed.pathname.split("/").filter(Boolean).length < 3) return false;
  const hasGlobalNavigation = /Sign in/i.test(text) && /Products/i.test(text) &&
    /Platform/i.test(text) && /Copilot/i.test(text);
  const hasRepositoryContent = /Release notes|No releases published|README|Files changed|Commits on|Latest commit|Issues\s+\d|Pull requests\s+\d|What's Changed/i.test(text);
  return hasGlobalNavigation && !hasRepositoryContent && text.length < 3_000;
}

interface DockerHubLinkedContent {
  readonly url: string;
  readonly discoveryMethod: "explicit-link" | "official-image-path";
  readonly title: string | null;
  readonly statusCode: number;
  readonly contentType: string;
  readonly responseBytes: number;
  readonly contentCharacters: number;
  readonly contentTruncated: boolean;
  readonly contentSha256: string;
  readonly fetchedAt: string;
}

/**
 * Docker Hub's Official Image pages may return a client-rendered shell to a
 * non-browser HTTP client. When that page explicitly says its full description
 * is hosted in docker-library/docs, follow only that first-party documentation
 * link and preserve its URL as separate provenance in the tool result.
 */
function dockerHubFullDescriptionRawUrl(html: string, pageUrl: string): { url: string; discoveryMethod: "explicit-link" | "official-image-path" } | null {
  let page: URL;
  try { page = new URL(pageUrl); } catch { return null; }
  if (page.hostname.toLowerCase() !== "hub.docker.com" ||
      !/^\/_\/[a-z0-9][a-z0-9._-]*$/i.test(page.pathname)) return null;
  const imageName = page.pathname.split("/").filter(Boolean)[1]?.toLowerCase();
  if (!imageName) return null;
  const hasTrimmedDescriptionNotice = /full description can be found at/i.test(html);
  if (hasTrimmedDescriptionNotice) {
    const normalizedHtml = html.replace(/\\\//g, "/");
    const hrefs = [...normalizedHtml.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi)];
    for (const match of hrefs) {
      const rawHref = match[1] ?? match[2] ?? "";
      let linked: URL;
      try { linked = new URL(rawHref, pageUrl); } catch { continue; }
      if (linked.hostname.toLowerCase() !== "github.com" || linked.protocol !== "https:") continue;
      const linkedPath = linked.pathname.match(/^\/docker-library\/docs\/(?:tree|blob)\/([^/]+)\/([^/]+)\/README\.md$/i);
      if (!linkedPath || linkedPath[2]?.toLowerCase() !== imageName) continue;
      return {
        url: "https://raw.githubusercontent.com/docker-library/docs/" +
          encodeURIComponent(linkedPath[1]!) + "/" + encodeURIComponent(linkedPath[2]!) + "/README.md",
        discoveryMethod: "explicit-link"
      };
    }
  }
  // Docker Official Images use the matching image directory in docker-library/docs.
  // This narrowly-scoped fallback is attempted only for the special /_/ namespace
  // and a page whose own title identifies it as an Official Image.
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? "";
  if (/official image/i.test(title)) {
    return {
      url: "https://raw.githubusercontent.com/docker-library/docs/master/" +
        encodeURIComponent(imageName) + "/README.md",
      discoveryMethod: "official-image-path"
    };
  }
  return null;
}

type PageRequest = (url: string, options: PublicHttpOptions) => Promise<PublicHttpResponse>;

export async function readPublicPage(
  rawUrl: string,
  signal?: AbortSignal,
  request: PageRequest = requestPublicHttps
): Promise<PublicPage> {
  const requestedUrl = rawUrl;
  let currentUrl = rawUrl;
  const redirects: PublicPageRedirect[] = [];
  const failure = (code: string, response?: PublicHttpResponse, extra: Record<string, unknown> = {}): Error => {
    const rawType = response?.headers["content-type"];
    const rawContentType = (Array.isArray(rawType) ? rawType[0] : rawType ?? "").trim();
    const contentType = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
    const error = new Error(code) as Error & { publicDiagnostics?: unknown };
    error.publicDiagnostics = {
      requestedUrl: requestedUrl.slice(0, 500),
      redirects: redirects.slice(0, MAX_REDIRECTS + 1),
      publicPage: {
        url: (response?.url ?? currentUrl).slice(0, 500),
        ...(response ? {
          statusCode: response.statusCode,
          contentType: contentType || null,
          rawContentType: rawContentType.slice(0, 200) || null,
          responseBytes: response.body.byteLength
        } : {}),
        ...extra
      }
    };
    return error;
  };
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    let response: PublicHttpResponse;
    try {
      response = await request(currentUrl, {
        maxBytes: MAX_PAGE_BYTES,
        timeoutMs: PAGE_TIMEOUT_MS,
        accept: "text/markdown, text/html;q=0.9, application/xhtml+xml;q=0.9, text/plain;q=0.8",
        ...(signal === undefined ? {} : { signal })
      });
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("PUBLIC_WEB_READ_FAILED");
      (error as Error & { publicDiagnostics?: unknown }).publicDiagnostics = {
        requestedUrl: requestedUrl.slice(0, 500),
        redirects: redirects.slice(0, MAX_REDIRECTS + 1),
        publicPage: { url: currentUrl.slice(0, 500) }
      };
      throw error;
    }
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      const location = response.headers.location;
      if (typeof location !== "string") throw failure("PUBLIC_WEB_REDIRECT_NOT_ALLOWED", response);
      let nextUrl: string;
      try { nextUrl = new URL(location, response.url).toString(); }
      catch { throw failure("PUBLIC_WEB_REDIRECT_INVALID", response); }
      if (redirect === MAX_REDIRECTS) {
        redirects.push({ from: response.url, statusCode: response.statusCode, to: nextUrl });
        throw failure("PUBLIC_WEB_REDIRECT_NOT_ALLOWED", response, { blockedRedirect: true });
      }
      redirects.push({ from: response.url, statusCode: response.statusCode, to: nextUrl });
      currentUrl = nextUrl;
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw failure(`PUBLIC_WEB_UPSTREAM_HTTP_ERROR_${response.statusCode}`, response);
    }
    const rawType = response.headers["content-type"];
    const rawContentType = (Array.isArray(rawType) ? rawType[0] : rawType ?? "").trim();
    const contentType = rawContentType.split(";")[0]!.trim().toLowerCase();
    const source = new TextDecoder("utf-8", { fatal: false }).decode(response.body);
    const htmlSignature = /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(source.slice(0, 2_048));
    const isMarkdown = contentType === "text/markdown";
    const isPlainText = contentType === "text/plain";
    const isHtml = ["text/html", "application/xhtml+xml"].includes(contentType) ||
      (!["text/plain", "text/markdown"].includes(contentType) && htmlSignature);
    if (!isHtml && !isPlainText && !isMarkdown) {
      throw failure("PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED", response, {
        htmlSignatureDetected: htmlSignature
      });
    }
    const sourceType: PublicPage["sourceType"] = isHtml ? "html" : isMarkdown ? "markdown" : "text";
    const documentText = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
    const extracted = isPlainText || isMarkdown
      ? {
          title: isMarkdown ? markdownDocumentTitle(documentText) : null,
          text: documentText,
          extractionMethod: "document" as const,
          candidateCharacters: { main: 0, article: 0, document: documentText.length }
        }
      : htmlToText(source);
    const contentCharacters = extracted.text.length;
    const text = extracted.text.slice(0, MAX_PAGE_TEXT_CHARACTERS);
    const emptyContent = !text;
    const navigationOnly = !emptyContent && isNavigationOnlyText(text);
    const incompleteGitHubShell = !emptyContent && !navigationOnly && isGitHubNavigationShell(response.url, text);
    const lowQualityHtml = isHtml && !isSubstantiveHtmlText(text);
    if (lowQualityHtml) {
      const linkedSource = dockerHubFullDescriptionRawUrl(source, response.url);
      if (linkedSource) {
        try {
          const linkedPage = await readPublicPage(linkedSource.url, signal, request);
          const provenance = "[Docker Hub 页面未在当前 HTTP 响应中提供完整说明；以下正文来自该页面明确链接的 Docker 官方镜像文档：" +
            linkedPage.url + "]\n\n";
          const linkedText = provenance + linkedPage.text;
          const linkedContentTruncated = linkedPage.contentTruncated || linkedText.length > MAX_PAGE_TEXT_CHARACTERS;
          const linkedTextCapped = linkedText.slice(0, MAX_PAGE_TEXT_CHARACTERS);
          const linkedBodyDelivered = linkedTextCapped.slice(provenance.length);
          const linkedContentSource: DockerHubLinkedContent = {
            url: linkedPage.url,
            discoveryMethod: linkedSource.discoveryMethod,
            title: linkedPage.title,
            statusCode: linkedPage.statusCode ?? 200,
            contentType: linkedPage.rawContentType,
            responseBytes: linkedPage.responseBytes,
            contentCharacters: linkedPage.contentCharacters,
            contentTruncated: linkedPage.contentTruncated,
            contentSha256: createHash("sha256").update(linkedPage.text, "utf8").digest("hex"),
            fetchedAt: linkedPage.fetchedAt
          };
          return {
            requestedUrl,
            url: response.url,
            redirects,
            title: extracted.title,
            contentType,
            rawContentType: rawContentType.slice(0, 200) || contentType,
            sourceType,
            statusCode: response.statusCode,
            responseBytes: response.body.byteLength,
            candidateCharacters: extracted.candidateCharacters,
            text: linkedTextCapped,
            contentCharacters: linkedText.length,
            contentTruncated: linkedContentTruncated,
            contentQuality: "substantive",
            contentQualityReasons: [],
            sourceEvidence: [
              {
                url: response.url, role: "primary-page", extractedCharacters: extracted.text.length,
                extractedUtf8Bytes: Buffer.byteLength(extracted.text, "utf8"),
                extractedSha256: createHash("sha256").update(extracted.text, "utf8").digest("hex"),
                deliveredStartCharacter: null, deliveredEndCharacter: null, deliveredSha256: null
              },
              {
                url: linkedPage.url, role: "linked-content", extractedCharacters: linkedPage.contentCharacters,
                extractedUtf8Bytes: Buffer.byteLength(linkedPage.text, "utf8"),
                extractedSha256: createHash("sha256").update(linkedPage.text, "utf8").digest("hex"),
                deliveredStartCharacter: provenance.length,
                deliveredEndCharacter: provenance.length + linkedBodyDelivered.length,
                deliveredSha256: createHash("sha256").update(linkedBodyDelivered, "utf8").digest("hex")
              }
            ],
            extractionMethod: "linked-content",
            linkedContentSource,
            fetchedAt: new Date().toISOString()
          };
        } catch {
          // Keep the original low-quality page failure. A broken supplemental
          // link must never turn an incomplete Docker Hub response into success.
        }
      }
    }
    if (emptyContent || navigationOnly || incompleteGitHubShell || lowQualityHtml) {
      const errorCode = emptyContent ? "PUBLIC_WEB_CONTENT_EMPTY" :
        lowQualityHtml ? "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT" : "PUBLIC_WEB_CONTENT_INCOMPLETE";
      throw failure(errorCode, response, {
        title: extracted.title,
        extractionMethod: extracted.extractionMethod,
        qualityStatus: "rejected",
        extractedCharacters: contentCharacters,
        candidateCharacters: extracted.candidateCharacters
      });
    }
    const contentQuality = isHtml ? htmlContentQuality(text) : { quality: "substantive" as const, reasons: [] as string[] };
    const sourceEvidence: PublicPageSourceEvidence[] = [{
      url: response.url, role: "primary-page", extractedCharacters: contentCharacters,
      extractedUtf8Bytes: Buffer.byteLength(extracted.text, "utf8"),
      extractedSha256: createHash("sha256").update(extracted.text, "utf8").digest("hex"),
      deliveredStartCharacter: 0, deliveredEndCharacter: text.length,
      deliveredSha256: createHash("sha256").update(text, "utf8").digest("hex")
    }];
    return {
      requestedUrl,
      url: response.url,
      redirects,
      title: extracted.title,
      contentType,
      rawContentType: rawContentType.slice(0, 200) || contentType,
      sourceType,
      statusCode: response.statusCode,
      responseBytes: response.body.byteLength,
      candidateCharacters: extracted.candidateCharacters,
      text,
      contentCharacters,
      contentTruncated: contentCharacters > MAX_PAGE_TEXT_CHARACTERS,
      contentQuality: contentQuality.quality,
      contentQualityReasons: contentQuality.reasons,
      sourceEvidence,
      extractionMethod: extracted.extractionMethod,
      fetchedAt: new Date().toISOString()
    };
  }
  throw new Error("PUBLIC_WEB_REDIRECT_NOT_ALLOWED");
}
