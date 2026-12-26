import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PublicHttpOptions, PublicHttpResponse } from "../src/research/public-http.js";
import { readGitHubResource, type GitHubApiRequestTrace } from "../src/research/github-reader.js";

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
    assert.ok(page.text.includes("Latest release: v2.0.0"));
    assert.match(page.text, /Published at: 2026-12-18T12:00:00Z/);
    assert.match(page.text, /Improved search reliability/);
    assert.equal(calls.length, 1);
    assert.ok(calls[0]?.endsWith("/releases/latest"));
  });

  it("reports an empty formal Releases collection without substituting tags or commits", async () => {
    const calls: string[] = [];
    const request: MockRequest = async url => {
      calls.push(url);
      if (url.endsWith("/releases/latest")) return jsonResponse({ message: "Not Found" }, 404);
      if (url.endsWith("/releases?per_page=100")) return jsonResponse([]);
      throw new Error("Unexpected GitHub API URL: " + url);
    };

    const page = await readGitHubResource("https://github.com/example/project/releases", undefined, request);
    assert.ok(page);
    assert.equal(page.title, "example/project · no GitHub Releases");
    assert.match(page.text, /Formal GitHub Releases: none/);
    assert.match(page.text, /Published stable releases in the returned collection: 0/);
    assert.match(page.text, /Published pre-releases in the returned collection: 0/);
    assert.match(page.text, /empty releases array \(\[\]\)/);
    assert.match(page.text, /Git tags and commits are separate records/);
    assert.equal(calls.length, 2);
    assert.ok(calls[0]?.endsWith("/releases/latest"));
    assert.ok(calls[1]?.endsWith("/releases?per_page=100"));
  });

  it("does not report draft-only entries as published Releases", async () => {
    const request: MockRequest = async url => {
      if (url.endsWith("/releases/latest")) return jsonResponse({ message: "Not Found" }, 404);
      if (url.endsWith("/releases?per_page=100")) return jsonResponse([
        { draft: true, tag_name: "draft-v1", published_at: null, html_url: "https://github.com/example/project/releases/tag/draft-v1" }
      ]);
      throw new Error("Unexpected GitHub API URL: " + url);
    };

    const page = await readGitHubResource("https://github.com/example/project/releases", undefined, request);
    assert.ok(page);
    assert.match(page.text, /Formal GitHub Releases: none published/);
    assert.match(page.text, /all entries are drafts/);
  });

  it("does not count pre-release-only repositories as having a stable Release", async () => {
    const request: MockRequest = async url => {
      if (url.endsWith("/releases/latest")) return jsonResponse({ message: "Not Found" }, 404);
      if (url.endsWith("/releases?per_page=100")) return jsonResponse([
        {
          draft: false,
          prerelease: true,
          tag_name: "v0.9.0-rc1",
          published_at: "2026-12-18T12:00:00Z",
          html_url: "https://github.com/example/project/releases/tag/v0.9.0-rc1"
        }
      ]);
      throw new Error("Unexpected GitHub API URL: " + url);
    };

    const page = await readGitHubResource("https://github.com/example/project/releases", undefined, request);
    assert.ok(page);
    assert.equal(page.title, "example/project · no stable GitHub Releases");
    assert.match(page.text, /Formal stable GitHub Releases: none/);
    assert.match(page.text, /Published pre-releases: v0.9.0-rc1/);
    assert.match(page.text, /not stable Releases/);
  });

  it("labels a specifically requested pre-release as a pre-release", async () => {
    const request: MockRequest = async url => {
      if (url.endsWith("/releases/tags/v0.9.0-rc1")) {
        return jsonResponse({
          tag_name: "v0.9.0-rc1",
          name: "Release candidate",
          prerelease: true,
          published_at: "2026-12-18T12:00:00Z",
          body: "Release candidate notes.",
          html_url: "https://github.com/example/project/releases/tag/v0.9.0-rc1"
        });
      }
      throw new Error("Unexpected GitHub API URL: " + url);
    };
    const page = await readGitHubResource(
      "https://github.com/example/project/releases/tag/v0.9.0-rc1", undefined, request
    );
    assert.ok(page);
    assert.match(page.text, /GitHub pre-release \(not a stable Release\)/);
    assert.match(page.text, /Release tag: v0\.9\.0-rc1/);
    assert.doesNotMatch(page.text, /Latest release: v0\.9\.0-rc1/);
  });

  it("routes direct GitHub Releases API URLs through the JSON reader", async () => {
    const calls: Array<{ url: string; accept: string }> = [];
    const request: MockRequest = async (url, options) => {
      calls.push({ url, accept: options.accept });
      if (url === requestedUrl) return jsonResponse([]);
      throw new Error("Unexpected GitHub API URL: " + url);
    };

    const requestedUrl = "https://api.github.com/repos/example/project/releases";
    const page = await readGitHubResource(requestedUrl, undefined, request);
    assert.ok(page);
    assert.equal(page.url, requestedUrl);
    assert.equal(page.title, "example/project · exact GitHub Releases API response");
    const evidence = JSON.parse(page.text) as { returned_count: number; included_count: number; entries: unknown[] };
    assert.equal(evidence.returned_count, 0);
    assert.equal(evidence.included_count, 0);
    assert.deepEqual(evidence.entries, []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, requestedUrl);
    assert.equal(calls[0]?.accept, "application/vnd.github+json");
  });

  it("returns auditable HTTP status and empty-array evidence for the Releases API", async () => {
    const trace: GitHubApiRequestTrace[] = [];
    const request: MockRequest = async url => {
      if (url.endsWith("/releases/latest")) {
        return { ...jsonResponse({ message: "Not Found" }, 404), url };
      }
      if (url.endsWith("/releases?per_page=100")) {
        return { ...jsonResponse([]), url };
      }
      throw new Error("Unexpected GitHub API URL: " + url);
    };

    const page = await readGitHubResource(
      "https://github.com/example/project/releases", undefined, request, trace
    );
    assert.ok(page);
    assert.deepEqual(trace.map(item => ({
      url: item.url,
      statusCode: item.statusCode,
      contentType: item.contentType,
      resultKind: item.resultKind,
      itemCount: item.itemCount
    })), [
      {
        url: "https://api.github.com/repos/example/project/releases/latest",
        statusCode: 404,
        contentType: "application/json",
        resultKind: "http_error",
        itemCount: undefined
      },
      {
        url: "https://api.github.com/repos/example/project/releases?per_page=100",
        statusCode: 200,
        contentType: "application/json",
        resultKind: "empty_array",
        itemCount: 0
      }
    ]);
    assert.deepEqual(page.apiRequests, trace);
    assert.equal(trace[1]?.responsePreview, "[]");
    assert.equal(trace[1]?.itemCount, 0);
  });

  it("preserves a safe HTTP 415 diagnostic in the API trace", async () => {
    const trace: GitHubApiRequestTrace[] = [];
    const request: MockRequest = async url => ({
      ...jsonResponse({ message: "Unsupported Media Type" }, 415),
      url
    });

    await assert.rejects(
      () => readGitHubResource(
        "https://github.com/example/project/releases", undefined, request, trace
      ),
      /GITHUB_API_UPSTREAM_HTTP_ERROR_415/
    );
    assert.equal(trace.length, 1);
    assert.equal(trace[0]?.statusCode, 415);
    assert.equal(trace[0]?.resultKind, "http_error");
    assert.equal(trace[0]?.errorCode, "GITHUB_API_UPSTREAM_HTTP_ERROR_415");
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

  it("does not substitute a different tag for a specifically requested release tag", async () => {
    const request: MockRequest = async url => {
      if (url.endsWith("/releases/tags/v1.0.0")) return jsonResponse({ message: "Not Found" }, 404);
      if (url.includes("/tags?")) return jsonResponse([{
        name: "v2.0.0",
        commit: { sha: "newer-tag" }
      }]);
      throw new Error("Unexpected GitHub API URL");
    };
    await assert.rejects(
      () => readGitHubResource("https://github.com/example/project/releases/tag/v1.0.0", undefined, request),
      /GITHUB_API_TAG_NOT_FOUND/
    );
  });

  it("requests the exact GitHub Releases API URL including its allowed pagination query", async () => {
    const requested: string[] = [];
    const request: MockRequest = async url => {
      requested.push(url);
      const response = jsonResponse([{ tag_name: "v1.2.3", name: "v1.2.3", published_at: "2026-12-19T00:00:00Z", prerelease: false, draft: false, html_url: "https://github.com/example/project/releases/tag/v1.2.3", body: "Notes" }]);
      return { ...response, url };
    };
    const exactUrl = "https://api.github.com/repos/example/project/releases?per_page=10&page=2";
    const page = await readGitHubResource(exactUrl, undefined, request);
    assert.ok(page);
    assert.equal(page.url, exactUrl);
    const evidence = JSON.parse(page.text) as { returned_count: number; entries: Array<{ tag_name: string; prerelease: boolean; draft: boolean }> };
    assert.equal(evidence.returned_count, 1);
    assert.equal(evidence.entries[0]?.tag_name, "v1.2.3");
    assert.equal(evidence.entries[0]?.prerelease, false);
    assert.equal(evidence.entries[0]?.draft, false);
    assert.deepEqual(requested, [exactUrl]);
    assert.equal(page.apiRequests[0]?.url, exactUrl);
  });

  it("preserves all six required fields for all ten releases without copying huge release bodies", async () => {
    let requestedMaxBytes = 0;
    const releases = Array.from({ length: 10 }, (_, index) => ({
      tag_name: "v" + (10 - index) + ".0.0", name: "Release " + index,
      published_at: "2026-12-19T00:00:00Z", prerelease: index === 1, draft: index === 9,
      html_url: "https://github.com/example/project/releases/tag/v" + (10 - index) + ".0.0",
      body: "Release notes detail. ".repeat(3_500)
    }));
    const request: MockRequest = async (url, options) => {
      requestedMaxBytes = options.maxBytes;
      return { ...jsonResponse(releases), url };
    };
    const exactUrl = "https://api.github.com/repos/example/project/releases?per_page=10";
    const page = await readGitHubResource(exactUrl, undefined, request);
    assert.ok(page);
    assert.equal(requestedMaxBytes, 2 * 1024 * 1024);
    const evidence = JSON.parse(page.text) as {
      record_type: string; returned_count: number; included_count: number;
      entries: Array<Record<string, unknown>>;
    };
    assert.equal(evidence.record_type, "github_releases_api_collection");
    assert.equal(evidence.returned_count, 10);
    assert.equal(evidence.included_count, 5);
    assert.equal(evidence.entries.length, 5);
    assert.equal((evidence as typeof evidence & { entries_truncated?: boolean }).entries_truncated, true);
    for (const entry of evidence.entries) {
      assert.equal(typeof entry.tag_name, "string");
      assert.equal(typeof entry.name, "string");
      assert.equal(typeof entry.published_at, "string");
      assert.equal(typeof entry.prerelease, "boolean");
      assert.equal(typeof entry.draft, "boolean");
      assert.equal(typeof entry.html_url, "string");
    }
    assert.equal(evidence.entries[1]?.prerelease, true);
    assert.equal(evidence.entries[4]?.draft, true);
    assert.ok(page.text.length <= 2_700);
    assert.doesNotMatch(page.text, /Release notes detail/);
  });

  it("rejects malformed API responses instead of claiming a successful read", async () => {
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
  it("preserves release notes beyond the former 2,200-character cutoff and marks any remaining truncation", async () => {
    const longBody = "Security advisory details. ".repeat(180);
    const request: MockRequest = async url => ({
      ...jsonResponse({
        tag_name: "v9.9.9",
        name: "v9.9.9",
        published_at: "2026-12-19T00:00:00Z",
        prerelease: false,
        draft: false,
        html_url: "https://github.com/example/project/releases/tag/v9.9.9",
        body: longBody
      }),
      url
    });
    const page = await readGitHubResource("https://github.com/example/project/releases", undefined, request);
    assert.ok(page);
    assert.ok(page.text.includes(longBody.slice(0, 4_500)));
    assert.match(page.text, /source body characters: \d+; truncated: no/);
    assert.ok(page.text.length > 2_700);
  });

});


describe("GitHub API timeout evidence", () => {
  it("uses a 15-second request budget and records failures that happen before HTTP headers arrive", async () => {
    const trace: GitHubApiRequestTrace[] = [];
    let observedTimeout = 0;
    const request: MockRequest = async (_url, options) => {
      observedTimeout = options.timeoutMs;
      throw new Error("PUBLIC_WEB_REQUEST_TIMEOUT");
    };
    await assert.rejects(
      () => readGitHubResource("https://api.github.com/repos/example/project/releases?per_page=10", undefined, request, trace),
      /PUBLIC_WEB_REQUEST_TIMEOUT/
    );
    assert.equal(observedTimeout, 15_000);
    assert.equal(trace.length, 1);
    assert.equal(trace[0]?.statusCode, undefined);
    assert.equal(trace[0]?.stage, "request");
    assert.equal(trace[0]?.errorCode, "PUBLIC_WEB_REQUEST_TIMEOUT");
    assert.equal(trace[0]?.resultKind, "request_error");
    assert.ok(typeof trace[0]?.elapsedMs === "number");
  });
});
