import { requestPublicHttps, type PublicHttpOptions, type PublicHttpResponse } from "./public-http.js";

const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 1_000_000;
const MAX_PAGE_TEXT_CHARACTERS = 24_000;
const PAGE_TIMEOUT_MS = 8_000;

export interface PublicPage {
  readonly url: string;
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
  readonly extractionMethod: "main" | "article" | "document";
  readonly fetchedAt: string;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const EXCLUDED_TAGS = new Set(["nav", "header", "footer", "aside", "script", "style", "noscript", "svg", "iframe", "form"]);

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
  if (/\bhidden\b/i.test(attributes) || /\baria-hidden\s*=\s*["']true["']/i.test(attributes)) return true;
  if (role.toLowerCase() === "navigation") return true;
  if (role.toLowerCase() === "menu" || role.toLowerCase() === "menubar" || role.toLowerCase() === "tablist") return true;
  return /global[-_ ]?nav|repository[-_ ]?(?:nav|navigation)|side[-_ ]?bar|sidebar|breadcrumb|app[-_ ]?header|site[-_ ]?header|site[-_ ]?footer|underline[-_ ]?nav|flash[-_ ]?container|(?:^|[-_ ])(?:nav|navbar|navigation|menu|header|footer|toolbar|topbar|pagination|social|share)(?:$|[-_ ])/.test(identity);
}

function visibleHtmlText(fragment: string): string {
  const tokens = /<!--[\s\S]*?-->|<![^>]*>|<\/?([a-z][\w:-]*)\b([^>]*)>/gi;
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
  readonly extractionMethod: "main" | "article" | "document";
  readonly candidateCharacters: {
    readonly main: number;
    readonly article: number;
    readonly document: number;
  };
}

export function htmlToText(html: string): HtmlTextExtraction {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
  // GitHub embeds large JSON payloads in script elements. Those payloads can
  // contain literal closing-tag strings (for example "</body>"), which make
  // a regex over the raw response truncate the real document to its skip link.
  // Remove non-rendered blocks before locating main/article/body boundaries.
  const structuralHtml = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
  const main = structuralHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1];
  const article = structuralHtml.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)?.[1];
  const body = structuralHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1];
  const mainText = main === undefined ? "" : visibleHtmlText(main);
  const articleText = article === undefined ? "" : visibleHtmlText(article);
  const documentText = visibleHtmlText(body ?? structuralHtml);
  const selected = mainText
    ? { text: mainText, extractionMethod: "main" as const }
    : articleText
      ? { text: articleText, extractionMethod: "article" as const }
      : { text: documentText, extractionMethod: "document" as const };
  return {
    title: title ? decodeHtmlText(title).replace(/\s+/g, " ").trim().slice(0, 240) || null : null,
    ...selected,
    candidateCharacters: {
      main: mainText.length,
      article: articleText.length,
      document: documentText.length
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

type PageRequest = (url: string, options: PublicHttpOptions) => Promise<PublicHttpResponse>;

export async function readPublicPage(
  rawUrl: string,
  signal?: AbortSignal,
  request: PageRequest = requestPublicHttps
): Promise<PublicPage> {
  let currentUrl = rawUrl;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await request(currentUrl, {
      maxBytes: MAX_PAGE_BYTES,
      timeoutMs: PAGE_TIMEOUT_MS,
      accept: "text/markdown, text/html;q=0.9, application/xhtml+xml;q=0.9, text/plain;q=0.8",
      ...(signal === undefined ? {} : { signal })
    });
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      const location = response.headers.location;
      if (typeof location !== "string" || redirect === MAX_REDIRECTS) throw new Error("PUBLIC_WEB_REDIRECT_NOT_ALLOWED");
      try { currentUrl = new URL(location, response.url).toString(); }
      catch { throw new Error("PUBLIC_WEB_REDIRECT_INVALID"); }
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`PUBLIC_WEB_UPSTREAM_HTTP_ERROR_${response.statusCode}`);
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
      const error = new Error("PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED") as Error & { publicDiagnostics?: unknown };
      error.publicDiagnostics = { publicPage: {
        url: response.url.slice(0, 500),
        statusCode: response.statusCode,
        rawContentType: rawContentType.slice(0, 200) || null,
        contentType: contentType || null,
        responseBytes: response.body.byteLength,
        htmlSignatureDetected: htmlSignature
      } };
      throw error;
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
    if (emptyContent || navigationOnly || incompleteGitHubShell) {
      const errorCode = emptyContent ? "PUBLIC_WEB_CONTENT_EMPTY" : "PUBLIC_WEB_CONTENT_INCOMPLETE";
      const error = new Error(errorCode) as Error & { publicDiagnostics?: unknown };
      error.publicDiagnostics = {
        publicPage: {
          url: response.url.slice(0, 500),
          statusCode: response.statusCode,
          contentType,
          responseBytes: response.body.byteLength,
          title: extracted.title,
          extractionMethod: extracted.extractionMethod,
          candidateCharacters: extracted.candidateCharacters
        }
      };
      throw error;
    }
    return {
      url: response.url,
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
      extractionMethod: extracted.extractionMethod,
      fetchedAt: new Date().toISOString()
    };
  }
  throw new Error("PUBLIC_WEB_REDIRECT_NOT_ALLOWED");
}
