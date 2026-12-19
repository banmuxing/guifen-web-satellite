import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PublicHttpOptions, PublicHttpResponse } from "../src/research/public-http.js";
import { readGitHubResource } from "../src/research/github-reader.js";

function jsonResponse(value: unknown, statusCode = 200): PublicHttpResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json; charset=utf-8" },
    body: new TextEncoder().encode(JSON.stringify(value)),
    url: "https://api.github.com/"
  };
}

type MockRequest = (url: string, options: PublicHttpOptions) => Promise<PublicHttpResponse>;

describe("GitHub official API research reader", () => {
  it("reads the latest formal release and its published notes from the official API", async () => {
    const calls: string[] = [];
    const request: MockRequest = async url => {
      calls.push(url);
      return jsonResponse({
        tag_name: "v2.0.0",
        name: "Version 2.0.0",
        published_at: "2026-12-18T12:00:00Z",
        body: "## Highlights\n- Improved search reliability.",
        html_url: "https://github.com/example/project/releases/tag/v2.0.0"
      });
    };

    const page = await readGitHubResource("https://github.com/example/project/releases", undefined, request);
    assert.ok(page);
    assert.equal(page.sourceType, "github_api");
    assert.match(page.text, /Latest release: v2\.0\.0/);
    assert.match(page.text, /Published at: 2026-12-18T12:00:00Z/);
    assert.match(page.text, /Improved search reliability/);
    assert.equal(calls.length, 1);
    assert.match(calls[0]!, /api\.github\.com\/repos\/example\/project\/releases/);
  });

  it("distinguishes a Git tag from a formal release when releases are absent", async () => {
    const calls: string[] = [];
    const request: MockRequest = async url => {
      calls.push(url);
      if (url.endsWith("/releases/latest")) return jsonResponse({ message: "Not Found" }, 404);
      if (url.includes("/tags?")) return jsonResponse([{
        name: "2026.12.18-d370bd309",
        commit: { sha: "abc123" }
      }]);
      if (url.endsWith("/commits/abc123")) return jsonResponse({
        sha: "abc123",
        html_url: "https://github.com/example/project/commit/abc123",
        commit: {
          message: "Document contributor testing expectations",
          committer: { date: "2026-12-18T09:00:00Z" }
        }
      });
      throw new Error("Unexpected GitHub API URL");
    };

    const page = await readGitHubResource("https://github.com/example/project/releases", undefined, request);
    assert.ok(page);
    assert.match(page.text, /latest Git tag \(not a formal GitHub Release\)/);
    assert.match(page.text, /2026\.12\.18-d370bd309/);
    assert.match(page.text, /2026-12-18T09:00:00Z/);
    assert.match(page.text, /No formal release notes/);
    assert.equal(calls.length, 3);
  });

  it("reads a specific commit through the GitHub API", async () => {
    const request: MockRequest = async () => jsonResponse({
      sha: "0123456789abcdef",
      html_url: "https://github.com/example/project/commit/0123456789abcdef",
      commit: {
        message: "Fix a bug",
        committer: { date: "2026-12-19T01:00:00Z" }
      }
    });
    const page = await readGitHubResource("https://github.com/example/project/commit/0123456789abcdef", undefined, request);
    assert.ok(page);
    assert.match(page.text, /Record type: Git commit/);
    assert.match(page.text, /Fix a bug/);
  });

  it("does not route unrelated GitHub pages through the API adapter", async () => {
    let called = false;
    const request: MockRequest = async () => {
      called = true;
      return jsonResponse({});
    };
    const page = await readGitHubResource("https://github.com/example/project/issues", undefined, request);
    assert.equal(page, null);
    assert.equal(called, false);
  });

  it("rejects malformed or non-success API responses instead of claiming a successful read", async () => {
    const notFound: MockRequest = async () => jsonResponse({ message: "Not Found" }, 404);
    await assert.rejects(
      () => readGitHubResource("https://github.com/example/project/releases", undefined, notFound),
      /GITHUB_API_RESOURCE_NOT_FOUND/
    );
    const invalid: MockRequest = async () => ({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: new TextEncoder().encode("{"),
      url: "https://api.github.com/"
    });
    await assert.rejects(
      () => readGitHubResource("https://github.com/example/project/releases", undefined, invalid),
      /GITHUB_API_RESPONSE_INVALID/
    );
  });
});
