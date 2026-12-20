import { requestPublicHttps } from "./public-http.js";

const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 1_000_000;
const PAGE_TIMEOUT_MS = 8_000;

export interface PublicPage {
  readonly url: string;
  readonly title: string | null;
  readonly contentType: string;
  readonly statusCode?: number;
  readonly text: string;
  readonly fetchedAt: string;
}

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
      return Number.isSafeInteger(number) && number > 0 && number <= 0x10ffff
        ? String.fromCodePoint(number)
        : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => {
      const number = Number.parseInt(code, 16);
      return Number.isSafeInteger(number) && number > 0 && number <= 0x10ffff
        ? String.fromCodePoint(number)
        : " ";
    });
}

export function htmlToText(html: string): { title: string | null; text: string } {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
  const mainContent = html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] ?? html;
  const cleaned = mainContent
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return {
    title: title ? decodeHtmlText(title).replace(/\s+/g, " ").trim().slice(0, 240) || null : null,
    text: decodeHtmlText(cleaned).replace(/[\t\r ]+/g, " ").replace(/\n\s+/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
  };
}

function isGitHubNavigationShell(url: string, text: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.hostname.toLowerCase() !== "github.com" ||
      parsed.pathname.split("/").filter(Boolean).length < 3) return false;
  const hasGlobalNavigation = /Sign in/i.test(text) && /Products/i.test(text) &&
    /Platform/i.test(text) && /Copilot/i.test(text);
  const hasRepositoryContent = /Release notes|No releases published|README|Files changed|Commits on|Latest commit|Issues\s+\d|Pull requests\s+\d/i.test(text);
  return hasGlobalNavigation && !hasRepositoryContent && text.length < 3_000;
}

export async function readPublicPage(rawUrl: string, signal?: AbortSignal): Promise<PublicPage> {
  let currentUrl = rawUrl;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await requestPublicHttps(currentUrl, {
      maxBytes: MAX_PAGE_BYTES,
      timeoutMs: PAGE_TIMEOUT_MS,
      accept: "text/html, application/xhtml+xml, text/plain;q=0.9",
      ...(signal === undefined ? {} : { signal })
    });
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      const location = response.headers.location;
      if (typeof location !== "string" || redirect === MAX_REDIRECTS) {
        throw new Error("PUBLIC_WEB_REDIRECT_NOT_ALLOWED");
      }
      try {
        currentUrl = new URL(location, response.url).toString();
      } catch {
        throw new Error("PUBLIC_WEB_REDIRECT_INVALID");
      }
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`PUBLIC_WEB_UPSTREAM_HTTP_ERROR_${response.statusCode}`);
    }
    const rawType = response.headers["content-type"];
    const contentType = (Array.isArray(rawType) ? rawType[0] : rawType ?? "").split(";")[0]!.trim().toLowerCase();
    if (!["text/html", "application/xhtml+xml", "text/plain"].includes(contentType)) {
      throw new Error("PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED");
    }
    const source = new TextDecoder("utf-8", { fatal: false }).decode(response.body);
    const extracted = contentType === "text/plain"
      ? { title: null, text: source.replace(/\r\n?/g, "\n").trim() }
      : htmlToText(source);
    const text = extracted.text.slice(0, 24_000);
    if (!text) throw new Error("PUBLIC_WEB_CONTENT_EMPTY");
    if (isGitHubNavigationShell(response.url, text)) {
      throw new Error("PUBLIC_WEB_CONTENT_INCOMPLETE");
    }
    return {
      url: response.url,
      title: extracted.title,
      contentType,
      statusCode: response.statusCode,
      text,
      fetchedAt: new Date().toISOString()
    };
  }
  throw new Error("PUBLIC_WEB_REDIRECT_NOT_ALLOWED");
}
