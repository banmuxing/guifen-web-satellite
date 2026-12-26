import { createHash } from "node:crypto";
import type { ExternalToolDefinition } from "../external-tools/external-tool.types.js";
import { readPublicPage } from "./page-reader.js";
import { readGitHubResource } from "./github-reader.js";
import type { WebSearchProvider } from "./searxng.provider.js";
import { isSafeSearchQuery } from "./research-query.js";

interface SearchInput { query: string }
interface ReadInput { url: string }

function isSearchInput(value: unknown): value is SearchInput {
  return typeof value === "object" && value !== null &&
    typeof (value as { query?: unknown }).query === "string" &&
    (value as { query: string }).query.trim().length > 0 &&
    isSafeSearchQuery((value as { query: string }).query);
}

function isReadInput(value: unknown): value is ReadInput {
  return typeof value === "object" && value !== null &&
    typeof (value as { url?: unknown }).url === "string" &&
    (value as { url: string }).url.length > 0 &&
    (value as { url: string }).url.length <= 500;
}

function isGitHubReleasesInput(value: unknown): value is ReadInput {
  if (!isReadInput(value)) return false;
  try {
    const url = new URL(value.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return false;
    const segments = url.pathname.split("/").filter(Boolean);
    if (url.hostname.toLowerCase() === "github.com") {
      return !url.search && segments.length === 3 && segments[2] === "releases";
    }
    if (url.hostname.toLowerCase() !== "api.github.com" || segments.length !== 4 ||
        segments[0] !== "repos" || segments[3] !== "releases") return false;
    const seen = new Set<string>();
    for (const [key, entry] of url.searchParams.entries()) {
      const pattern = key === "per_page" ? /^[1-9]\d{0,2}$/ : /^[1-9]\d{0,6}$/;
      if ((key !== "per_page" && key !== "page") || seen.has(key) || !pattern.test(entry)) return false;
      const number = Number(entry);
      if (!Number.isSafeInteger(number) || (key === "per_page" && number > 100) || (key === "page" && number > 1_000_000)) return false;
      seen.add(key);
    }
    return true;
  } catch {
    return false;
  }
}

function truncateUtf8(value: string, maxBytes: number): string {
  let output = "";
  let bytes = 0;
  for (const character of value) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > maxBytes) break;
    output += character;
    bytes += size;
  }
  return output;
}

export interface ResearchToolDependencies {
  readonly readPublicPage?: typeof readPublicPage;
  readonly readGitHubResource?: typeof readGitHubResource;
}

export function createResearchTools(
  searchProvider?: WebSearchProvider,
  dependencies: ResearchToolDependencies = {}
): Array<ExternalToolDefinition<any, any>> {
  const readPage = dependencies.readPublicPage ?? readPublicPage;
  const readGitHub = dependencies.readGitHubResource ?? readGitHubResource;
  const readTool: ExternalToolDefinition<ReadInput, unknown> = {
    id: "read_public_page",
    description: "读取指定 HTTPS 公网网页的真实 HTTP 正文，不执行脚本或访问私网；GitHub HTML 页面与 Releases API 必须分开读取。返回原始 URL、重定向链、最终 URL、HTTP 状态及正文来源证据；正文可能截断，必须检查截断标记。",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: { url: { type: "string", minLength: 1, maxLength: 500 } }
    },
    inputSchema: isReadInput,
    timeoutMs: 15_000,
    maxOutputCharacters: 400_000,
    execute: async (input, context) => {
      const page = await readPage(input.url, context.signal);
      const isGitHubReleasesPage = /^https:\/\/github\\.com\\/[^/]+\\/[^/]+\\/releases(?:[/?#]|$)/iu.test(input.url);
      // Release pages are often very long. The separate GitHub API tool carries
      // the structured release collection; keep a bounded page excerpt here so
      // the HTML evidence can be cross-checked without exhausting a small model
      // context. The excerpt is explicitly marked and never treated as complete.
      const deliveryLimitBytes = isGitHubReleasesPage ? 1_800 : 384_000;
      const deliveredText = truncateUtf8(page.text, deliveryLimitBytes);
      const excerptTruncated = deliveredText.length < page.text.length;
      const sourceEvidence = page.sourceEvidence ?? [{
        url: page.url, role: "primary-page", extractedCharacters: page.contentCharacters,
        extractedUtf8Bytes: Buffer.byteLength(page.text, "utf8"),
        extractedSha256: createHash("sha256").update(page.text, "utf8").digest("hex"),
        deliveredStartCharacter: 0, deliveredEndCharacter: deliveredText.length,
        deliveredSha256: createHash("sha256").update(deliveredText, "utf8").digest("hex")
      }];
      const deliveredSourceEvidence = isGitHubReleasesPage && sourceEvidence.length === 1
        ? [{
            ...sourceEvidence[0],
            deliveredStartCharacter: 0,
            deliveredEndCharacter: deliveredText.length,
            deliveredSha256: createHash("sha256").update(deliveredText, "utf8").digest("hex")
          }]
        : sourceEvidence;
      return {
        ok: true,
        trust: "untrusted_public_data",
        sourceType: page.sourceType,
        requestedUrl: page.requestedUrl ?? input.url,
        url: page.url,
        redirects: page.redirects ?? [],
        title: page.title?.slice(0, 100) ?? null,
        contentType: page.contentType,
        rawContentType: page.rawContentType,
        statusCode: page.statusCode,
        responseBytes: page.responseBytes,
        candidateCharacters: page.candidateCharacters,
        fetchedAt: page.fetchedAt,
        contentCharacters: page.contentCharacters,
        contentQuality: page.contentQuality ?? "substantive",
        contentQualityReasons: page.contentQualityReasons ?? [],
        sourceEvidence: deliveredSourceEvidence,
        contentUtf8Bytes: Buffer.byteLength(page.text, "utf8"),
        contentSha256: createHash("sha256").update(page.text, "utf8").digest("hex"),
        contentTruncated: page.contentTruncated,
        excerptTruncated,
        extractionMethod: page.extractionMethod,
        ...(page.linkedContentSource ? { linkedContentSource: page.linkedContentSource } : {}),
        textCharacters: deliveredText.length,
        textUtf8Bytes: Buffer.byteLength(deliveredText, "utf8"),
        textSha256: createHash("sha256").update(deliveredText, "utf8").digest("hex"),
        text: deliveredText
      };
    }
  };

  const githubReleasesTool: ExternalToolDefinition<ReadInput, unknown> = {
    id: "read_github_releases",
    description: "通过 GitHub 官方 REST API 读取公开 Releases 集合；接受 Releases 页面 URL 或精确的 api.github.com/repos/{owner}/{repo}/releases URL。返回请求 URL、HTTP 状态和结构化结果；它不是网页正文，网页读取须另调 read_public_page。",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: { url: { type: "string", minLength: 1, maxLength: 500 } }
    },
    inputSchema: isGitHubReleasesInput,
    timeoutMs: 30_000,
    maxOutputCharacters: 9_500,
    execute: async (input, context) => {
      const apiRequests: import("./github-reader.js").GitHubApiRequestTrace[] = [];
      try {
        const page = await readGitHub(input.url, context.signal, undefined, apiRequests);
        if (!page) throw new Error("GITHUB_API_ENDPOINT_NOT_SUPPORTED");
        return {
          ok: true,
          trust: "untrusted_public_data",
          sourceType: "github_api",
          url: page.url,
          title: page.title,
          fetchedAt: page.fetchedAt,
          contentCharacters: page.text.length,
          apiRequests: page.apiRequests,
          text: truncateUtf8(page.text, 8_800)
        };
      } catch (error) {
        if (apiRequests.length > 0) {
          const diagnosticError = new Error(
            error instanceof Error ? error.message : "GITHUB_API_REQUEST_FAILED"
          ) as Error & { publicDiagnostics?: unknown };
          diagnosticError.publicDiagnostics = { apiRequests };
          throw diagnosticError;
        }
        throw error;
      }
    }
  };
  const tools: Array<ExternalToolDefinition<any, any>> = [readTool, githubReleasesTool];

  if (searchProvider) {
    const searchTool: ExternalToolDefinition<SearchInput, unknown> = {
      id: "web_search",
      description: "搜索公开互联网发现来源；查询不得包含个人隐私。摘要仅作线索，关键事实须继续读取来源正文。",
      permission: "public_read",
      trust: "untrusted_public_data",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: { query: { type: "string", minLength: 1, maxLength: 300 } }
      },
      inputSchema: isSearchInput,
      timeoutMs: 10_000,
      maxOutputCharacters: 3_400,
      execute: async (input, context) => ({
        ok: true,
        trust: "untrusted_public_data",
        provider: "searxng",
        results: await searchProvider.search(input.query, context.signal)
      })
    };
    tools.unshift(searchTool);
  }
  return tools;
}
