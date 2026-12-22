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
    description: "读取 HTTPS 公网网页的实际 HTTP 响应与正文。此工具只读取用户提供的网页，不会将 GitHub 网页转换为 GitHub API 请求；接受 HTML、XHTML、Markdown 和纯文本。HTML 优先提取 main/article 和高质量内容容器；当动态站点的 HTML 外壳缺少正文时，只解析 application/json、JSON-LD 和受限 hydration 数据中的正文候选，不执行脚本、不加载远程资源。Docker Hub 官方镜像页若明确提示完整说明已被截短并提供 docker-library/docs 官方链接，可跟随该链接读取补充正文；若 HTTP 外壳没有嵌入链接，则仅对 /_/ 命名空间且标题明确标识 Official Image 的页面，按 docker-library/docs 对应镜像目录定位 README。两种补充方式都必须单独标明补充来源与发现方式，不得将补充来源伪装成原页面 HTTP 正文。HTML 正文需通过最低实质内容质量检查；HTTP 200 但只有导航、标签或短简介时明确失败。成功结果会分别返回 requestedUrl（最初请求地址）、redirects（逐跳 statusCode/from/to）、url（最终响应地址）、statusCode（最终响应状态）和 sourceEvidence（正文片段的实际来源 URL 与哈希）；这些字段属于 Core 工具的结构化事实，模型必须读取实际返回值，不得声称工具未提供。不得推测免费通道、费用或供应商内部处理方式。最多提取 96,000 字符，并向模型传递最多 384,000 UTF-8 字节；超过上限时明确标记截断，绝不把截断正文标记为完整。",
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
      const deliveredText = truncateUtf8(page.text, 384_000);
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
        sourceEvidence: page.sourceEvidence ?? [{
          url: page.url, role: "primary-page", extractedCharacters: page.contentCharacters,
          extractedUtf8Bytes: Buffer.byteLength(page.text, "utf8"),
          extractedSha256: createHash("sha256").update(page.text, "utf8").digest("hex"),
          deliveredStartCharacter: 0, deliveredEndCharacter: deliveredText.length,
          deliveredSha256: createHash("sha256").update(deliveredText, "utf8").digest("hex")
        }],
        contentUtf8Bytes: Buffer.byteLength(page.text, "utf8"),
        contentSha256: createHash("sha256").update(page.text, "utf8").digest("hex"),
        contentTruncated: page.contentTruncated,
        excerptTruncated: Buffer.byteLength(page.text, "utf8") > 384_000,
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
    description: "通过 GitHub 官方 REST API 独立核实公开 Releases 集合。接受 GitHub Releases 页面 URL，或 api.github.com/repos/{owner}/{repo}/releases 精确 API URL（仅允许 per_page/page 数字分页参数）；API URL 将按原样请求，不会改写成 HTML 页面读取。返回 API 请求 URL、HTTP 状态、Content-Type、JSON 结果类型、条目数量、空数组证据和结构化结果。用户同时要求读取网页时，必须另外调用 read_public_page，不得把 API 结果称为网页正文。",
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
      description: "搜索公开互联网以发现相关来源。查询词必须最小化且不得包含个人隐私。搜索摘要仅用于发现线索，关键事实必须继续调用 read_public_page 阅读来源正文。",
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
