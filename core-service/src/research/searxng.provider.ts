import { isIP } from "node:net";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

export interface WebSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly publishedAt: string | null;
  readonly engine: string | null;
}

export interface WebSearchProvider {
  search(query: string, signal?: AbortSignal): Promise<readonly WebSearchResult[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTrustedHttpEndpoint(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "metadata" || host === "metadata.google.internal") return false;
  if (host === "localhost" || host.endsWith(".localhost") || !host.includes(".")) return true;
  if (isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number);
    return a === 10 || a === 127 || (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168);
  }
  return false;
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) throw new Error("WEB_SEARCH_RESPONSE_TOO_LARGE");
  if (!response.body) throw new Error("WEB_SEARCH_RESPONSE_EMPTY");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("WEB_SEARCH_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new Error("WEB_SEARCH_RESPONSE_INVALID");
  }
}

export class SearXNGSearchProvider implements WebSearchProvider {
  private readonly endpoint: URL;

  constructor(baseUrl: string, private readonly maxResults = 2) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new Error("SEARXNG_BASE_URL_INVALID");
    }
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
        parsed.username || parsed.password || parsed.search || parsed.hash ||
        parsed.pathname !== "/" ||
        (parsed.protocol === "http:" && !isTrustedHttpEndpoint(parsed.hostname)) ||
        !Number.isSafeInteger(maxResults) || maxResults < 1 || maxResults > 8) {
      throw new Error("SEARXNG_CONFIGURATION_INVALID");
    }
    this.endpoint = parsed;
  }

  async search(query: string, signal?: AbortSignal): Promise<readonly WebSearchResult[]> {
    const normalized = query.trim();
    if (!normalized || normalized.length > 300) throw new Error("WEB_SEARCH_QUERY_INVALID");
    const url = new URL("/search", this.endpoint);
    url.searchParams.set("q", normalized);
    url.searchParams.set("format", "json");
    url.searchParams.set("language", "all");
    const controller = new AbortController();
    const onAbort = (): void => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(new Error("WEB_SEARCH_TIMEOUT")); }, 8_000);
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        redirect: "error",
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`WEB_SEARCH_UPSTREAM_HTTP_ERROR_${response.status}`);
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("WEB_SEARCH_RESPONSE_TYPE_INVALID");
      }
      const payload = await readBoundedJson(response, 512_000);
      if (!isRecord(payload) || !Array.isArray(payload.results)) {
        throw new Error("WEB_SEARCH_RESPONSE_INVALID");
      }
      const results: WebSearchResult[] = [];
      const seen = new Set<string>();
      for (const item of payload.results) {
        if (!isRecord(item) || typeof item.url !== "string" || typeof item.title !== "string") continue;
        try {
          const safeUrl = validatePublicHttpsUrl(item.url).toString();
          if (seen.has(safeUrl) || safeUrl.length > 500) continue;
          seen.add(safeUrl);
          results.push({
            title: item.title.replace(/\s+/g, " ").trim().slice(0, 100),
            url: safeUrl,
            snippet: typeof item.content === "string" ? item.content.replace(/\s+/g, " ").trim().slice(0, 140) : "",
            publishedAt: typeof item.publishedDate === "string" ? item.publishedDate.slice(0, 40) : null,
            engine: typeof item.engine === "string" ? item.engine.slice(0, 40) : null
          });
          if (results.length >= this.maxResults) break;
        } catch {
          continue;
        }
      }
      return results;
    } catch (error) {
      if (timedOut) throw new Error("WEB_SEARCH_TIMEOUT");
      if (signal?.aborted) throw new Error("WEB_SEARCH_CANCELLED");
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
