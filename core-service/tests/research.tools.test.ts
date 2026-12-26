import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ExternalToolExecutionContext } from "../src/external-tools/external-tool.types.js";
import type { GitHubPage } from "../src/research/github-reader.js";
import type { PublicPage } from "../src/research/page-reader.js";
import { createResearchTools } from "../src/research/research.tools.js";
import { ExternalToolRegistry } from "../src/external-tools/external-tool.registry.js";

const context: ExternalToolExecutionContext = {
  requestId: "source-separation-test",
  signal: new AbortController().signal
};

describe("research tools keep page and GitHub API sources separate", () => {
  it("reads a GitHub Releases URL as a real web page through read_public_page", async () => {
    const pageCalls: string[] = [];
    const apiCalls: string[] = [];
    const page: PublicPage = {
      url: "https://github.com/example/project/releases",
      title: "Releases · example/project",
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      sourceType: "html",
      statusCode: 200,
      responseBytes: 256,
      candidateCharacters: { main: 34, article: 34, document: 34 },
      text: "Actual HTML page text from GitHub.",
      contentCharacters: 34,
      contentTruncated: false,
      extractionMethod: "main",
      fetchedAt: "2026-12-19T00:00:00.000Z"
    };
    const githubPage: GitHubPage = {
      url: "https://github.com/example/project/releases",
      title: "example/project · no GitHub Releases",
      contentType: "application/vnd.github+json",
      text: "GitHub API returned []",
      fetchedAt: "2026-12-19T00:00:00.000Z",
      sourceType: "github_api",
      apiRequests: []
    };
    const tools = createResearchTools(undefined, {
      readPublicPage: async url => {
        pageCalls.push(url);
        return page;
      },
      readGitHubResource: async url => {
        apiCalls.push(url);
        return githubPage;
      }
    });

    const pageTool = tools.find(tool => tool.id === "read_public_page");
    const apiTool = tools.find(tool => tool.id === "read_github_releases");
    assert.ok(pageTool);
    assert.ok(apiTool);
    assert.ok(pageTool.description.length < 220);
    assert.ok(apiTool.description.length < 220);
    assert.equal(pageTool.inputSchema({ url: "https://github.com/example/project/releases" }), true);
    const result = await pageTool.execute({ url: "https://github.com/example/project/releases" }, context) as Record<string, unknown>;

    assert.equal(result.sourceType, "html");
    assert.equal(result.contentType, "text/html");
    assert.equal(result.rawContentType, "text/html; charset=utf-8");
    assert.equal(result.statusCode, 200);
    assert.equal(result.responseBytes, 256);
    assert.deepEqual(result.candidateCharacters, { main: 34, article: 34, document: 34 });
    assert.equal(result.text, "Actual HTML page text from GitHub.");
    assert.equal(result.contentTruncated, false);
    assert.equal(result.excerptTruncated, false);
    assert.equal(result.extractionMethod, "main");
    assert.ok(Number(pageTool.maxOutputCharacters) >= 8_500);
    assert.equal("apiRequests" in result, false);
    assert.deepEqual(pageCalls, ["https://github.com/example/project/releases"]);
    assert.deepEqual(apiCalls, []);
  });

  it("uses the dedicated GitHub Releases tool for official API evidence only", async () => {
    const pageCalls: string[] = [];
    const apiCalls: string[] = [];
    const githubPage: GitHubPage = {
      url: "https://github.com/example/project/releases",
      title: "example/project · no GitHub Releases",
      contentType: "application/vnd.github+json",
      text: "GitHub API returned []",
      fetchedAt: "2026-12-19T00:00:00.000Z",
      sourceType: "github_api",
      apiRequests: [{
        url: "https://api.github.com/repos/example/project/releases?per_page=100",
        statusCode: 200,
        contentType: "application/json",
        resultKind: "empty_array",
        itemCount: 0,
        responsePreview: "[]"
      }]
    };
    const tools = createResearchTools(undefined, {
      readPublicPage: async url => {
        pageCalls.push(url);
        throw new Error("Page reader must not be called by the API tool");
      },
      readGitHubResource: async url => {
        apiCalls.push(url);
        return githubPage;
      }
    });

    const apiTool = tools.find(tool => tool.id === "read_github_releases");
    assert.ok(apiTool);
    assert.equal(apiTool.inputSchema({ url: "https://github.com/example/project/releases" }), true);
    assert.equal(apiTool.inputSchema({ url: "https://api.github.com/repos/example/project/releases?per_page=10" }), true);
    assert.equal(apiTool.inputSchema({ url: "https://api.github.com/repos/example/project/releases?access_token=secret" }), false);
    const exactApiUrl = "https://api.github.com/repos/example/project/releases?per_page=10";
    await apiTool.execute({ url: exactApiUrl }, context);
    assert.equal(apiCalls[0], exactApiUrl);
    const result = await apiTool.execute({ url: "https://github.com/example/project/releases" }, context) as Record<string, unknown>;

    assert.equal(result.sourceType, "github_api");
    assert.equal(result.text, "GitHub API returned []");
    assert.ok(Array.isArray(result.apiRequests));
    assert.deepEqual(apiCalls, [exactApiUrl, "https://github.com/example/project/releases"]);
    assert.deepEqual(pageCalls, []);
  });
});


describe("research page text delivery", () => {
  it("passes a long Chinese page body to the model without the old 7,500-byte excerpt cut", async () => {
    const longText = "Docker Compose 中文正文段落，包含 services、volumes 和 depends_on 配置说明。".repeat(180);
    assert.ok(longText.length > 10_000);
    assert.ok(Buffer.byteLength(longText, "utf8") > 7_500);
    const page: PublicPage = {
      url: "https://docs.example.test/compose/",
      title: "Docker Compose",
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      sourceType: "html",
      statusCode: 200,
      responseBytes: Buffer.byteLength(longText, "utf8"),
      candidateCharacters: { main: 0, article: 0, document: longText.length },
      text: longText,
      contentCharacters: longText.length,
      contentTruncated: false,
      extractionMethod: "content",
      fetchedAt: "2026-12-21T00:00:00.000Z"
    };
    const tools = createResearchTools(undefined, { readPublicPage: async () => page });
    const readTool = tools.find(tool => tool.id === "read_public_page");
    assert.ok(readTool);
    const registry = new ExternalToolRegistry();
    registry.register(readTool);
    const result = await registry.execute("read_public_page", { url: page.url }, context, 0);
    assert.equal(result.ok, true);
    const data = result.data as Record<string, unknown>;
    assert.equal(data.text, longText);
    assert.equal(data.contentCharacters, longText.length);
    assert.equal(data.contentTruncated, false);
    assert.equal(data.excerptTruncated, false);
    assert.equal(data.extractionMethod, "content");
  });
});

describe("research public-page delivery ceiling", () => {
  it("delivers a page above the former 40k ceiling without silently truncating the evidence", async () => {
    const longText = "Docker Compose release evidence and changelog details. ".repeat(1_000);
    assert.ok(longText.length > 40_000 && longText.length < 96_000);
    const page: PublicPage = {
      url: "https://github.com/docker/compose/releases",
      title: "Releases · docker/compose",
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      sourceType: "html",
      statusCode: 200,
      responseBytes: Buffer.byteLength(longText, "utf8"),
      candidateCharacters: { main: longText.length, article: longText.length, document: longText.length },
      text: longText,
      contentCharacters: longText.length,
      contentTruncated: false,
      contentQuality: "substantive",
      extractionMethod: "main",
      fetchedAt: "2026-12-21T00:00:00.000Z"
    };
    const tools = createResearchTools(undefined, { readPublicPage: async () => page });
    const readTool = tools.find(tool => tool.id === "read_public_page");
    assert.ok(readTool);
    const result = await readTool.execute({ url: page.url }, context) as Record<string, unknown>;
    assert.ok(typeof result.text === "string");
    assert.ok((result.text as string).length < longText.length);
    assert.equal(result.textCharacters, (result.text as string).length);
    assert.ok(Number(result.textUtf8Bytes) <= 1_000);
    assert.equal(result.contentTruncated, false);
    assert.equal(result.excerptTruncated, true);
    assert.equal(result.contentCharacters, longText.length);
    assert.equal(result.contentSha256, (await import("node:crypto")).createHash("sha256").update(longText, "utf8").digest("hex"));
    const evidence = result.sourceEvidence as Array<Record<string, unknown>>;
    assert.equal(evidence[0]?.deliveredEndCharacter, (result.text as string).length);
  });
});



describe("research redirect provenance delivery", () => {
  it("passes the original URL, redirect chain, and final source URL to the model", async () => {
    const requestedUrl = "https://docs.example.test/compose/release-notes/";
    const finalUrl = "https://github.com/docker/compose/releases";
    const page: PublicPage = {
      requestedUrl,
      url: finalUrl,
      redirects: [{ statusCode: 302, from: requestedUrl, to: finalUrl }],
      title: "Releases · docker/compose",
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      sourceType: "html",
      statusCode: 200,
      responseBytes: 256,
      candidateCharacters: { main: 60, article: 60, document: 60 },
      text: "Docker Compose release notes contain substantive version and change details.",
      contentCharacters: 74,
      contentTruncated: false,
      extractionMethod: "main",
      fetchedAt: "2026-12-22T00:00:00.000Z"
    };
    const tools = createResearchTools(undefined, { readPublicPage: async () => page });
    const readTool = tools.find(tool => tool.id === "read_public_page");
    assert.ok(readTool);
    const result = await readTool.execute({ url: requestedUrl }, context) as Record<string, unknown>;

    assert.equal(result.requestedUrl, requestedUrl);
    assert.equal(result.url, finalUrl);
    assert.deepEqual(result.redirects, [{ statusCode: 302, from: requestedUrl, to: finalUrl }]);
    assert.equal(result.sourceEvidence && (result.sourceEvidence as Array<Record<string, unknown>>)[0]?.url, finalUrl);
  });
});
