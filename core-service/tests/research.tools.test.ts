import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ExternalToolExecutionContext } from "../src/external-tools/external-tool.types.js";
import type { GitHubPage } from "../src/research/github-reader.js";
import type { PublicPage } from "../src/research/page-reader.js";
import { createResearchTools } from "../src/research/research.tools.js";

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
