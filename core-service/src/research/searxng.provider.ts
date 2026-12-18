import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";
import { requestPublicHttps } from "./public-http.js";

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

export class SearXNGSearchProvider implements WebSearchProvider {
  private readonly endpoint: URL;

  constructor(baseUrl: string, private readonly maxResults = 8) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
      validatePublicHttpsUrl(parsed.toString());
    } catch {
      throw new Error("SEARXNG_BASE_URL_INVALID");
    }
    if (parsed.search || parsed.hash || parsed.pathname !== "/" ||
        !Number.isSafeInteger(maxResults) || maxResults < 1 || maxResults > 12) {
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
    const response = await requestPublicHttps(url.toString(), {
      maxBytes: 512_000,
      timeoutMs: 8_000,
      accept: "application/json",
      ...(signal === undefined ? {} : { signal })
    });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error("WEB_SEARCH_UPSTREAM_HTTP_ERROR");
    }
    const contentType = response.headers["content-type"];
    if (typeof contentType !== "string" || !contentType.toLowerCase().includes("application/json")) {
      throw new Error("WEB_SEARCH_RESPONSE_TYPE_INVALID");
    }
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(response.body)) as unknown;
    } catch {
      throw new Error("WEB_SEARCH_RESPONSE_INVALID");
    }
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
          title: item.title.replace(/\s+/g, " ").trim().slice(0, 200),
          url: safeUrl,
          snippet: typeof item.content === "string" ? item.content.replace(/\s+/g, " ").trim().slice(0, 700) : "",
          publishedAt: typeof item.publishedDate === "string" ? item.publishedDate.slice(0, 80) : null,
          engine: typeof item.engine === "string" ? item.engine.slice(0, 80) : null
        });
        if (results.length >= this.maxResults) break;
      } catch {
        continue;
      }
    }
    return results;
  }
}
