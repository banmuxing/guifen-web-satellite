import { requestPublicHttps, type PublicHttpOptions, type PublicHttpResponse } from "./public-http.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

export interface GitHubPage {
  readonly url: string;
  readonly title: string;
  readonly contentType: string;
  readonly text: string;
  readonly fetchedAt: string;
  readonly sourceType: "github_api";
  readonly apiRequests: readonly GitHubApiRequestTrace[];
}

export interface GitHubApiRequestTrace {
  readonly url: string;
  readonly statusCode?: number;
  readonly contentType: string;
  readonly resultKind: "empty_array" | "array" | "object" | "http_error" | "invalid_json" | "request_error";
  readonly elapsedMs?: number;
  readonly responseBytes?: number;
  readonly stage?: "request" | "response";
  readonly itemCount?: number;
  readonly responsePreview?: string;
  readonly errorCode?: string;
}

type JsonRequest = (
  url: string,
  options: PublicHttpOptions
) => Promise<PublicHttpResponse>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textValue(value: unknown, maxLength = 500): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, maxLength) : "";
}

function decodeJson(response: PublicHttpResponse): unknown {
  if (response.statusCode === 401) throw new Error("GITHUB_API_AUTH_REQUIRED");
  if (response.statusCode === 403 && response.headers["x-ratelimit-remaining"] === "0") {
    throw new Error("GITHUB_API_RATE_LIMITED");
  }
  if (response.statusCode === 403) throw new Error("GITHUB_API_FORBIDDEN");
  if (response.statusCode === 404) throw new Error("GITHUB_API_RESOURCE_NOT_FOUND");
  if (response.statusCode === 429) throw new Error("GITHUB_API_RATE_LIMITED");
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error("GITHUB_API_UPSTREAM_HTTP_ERROR_" + response.statusCode);
  }
  const rawType = response.headers["content-type"];
  const contentType = (Array.isArray(rawType) ? rawType[0] : rawType ?? "").toLowerCase();
  if (!contentType.includes("application/json")) throw new Error("GITHUB_API_RESPONSE_TYPE_INVALID");
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(response.body)) as unknown;
  } catch {
    throw new Error("GITHUB_API_RESPONSE_INVALID");
  }
}

function repositoryFromUrl(rawUrl: string): { url: URL; owner: string; repo: string; route: string[] } | null {
  const url = validatePublicHttpsUrl(rawUrl);
  if (url.hostname.toLowerCase() !== "github.com" || url.search || url.hash) return null;
  const route = url.pathname.split("/").filter(Boolean).map(segment => {
    try { return decodeURIComponent(segment); } catch { return ""; }
  });
  if (route.length < 3) return null;
  const [owner, repo] = route;
  if (!owner || !repo || !/^[A-Za-z0-9_.-]{1,100}$/.test(owner) ||
      !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) return null;
  return { url, owner, repo, route: route.slice(2) };
}

function apiUrl(owner: string, repo: string, suffix: string): string {
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${suffix}`;
}

async function requestJson(
  url: string,
  signal: AbortSignal | undefined,
  request: JsonRequest,
  trace: GitHubApiRequestTrace[]
): Promise<unknown> {
  const startedAt = Date.now();
  let response: PublicHttpResponse;
  try {
    response = await request(url, {
      // GitHub API latency can exceed five seconds during DNS/TLS setup or
      // under load. Keep the body bounded and use a realistic per-request deadline.
      maxBytes: 2 * 1024 * 1024,
      timeoutMs: 15_000,
      accept: "application/vnd.github+json",
      ...(signal === undefined ? {} : { signal })
    });
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    const errorCode = error instanceof Error && /^[A-Z0-9_]{1,100}$/.test(error.message)
      ? error.message
      : "GITHUB_API_REQUEST_FAILED";
    trace.push({
      url,
      contentType: "",
      resultKind: "request_error",
      elapsedMs,
      stage: "request",
      errorCode
    });
    throw error;
  }
  const rawType = response.headers["content-type"];
  const contentType = (Array.isArray(rawType) ? rawType[0] : rawType ?? "").split(";")[0]!.trim().toLowerCase();
  try {
    const value = decodeJson(response);
    trace.push({
      url: response.url || url,
      statusCode: response.statusCode,
      contentType,
      resultKind: Array.isArray(value) ? (value.length === 0 ? "empty_array" : "array") : "object",
      ...(Array.isArray(value) ? { itemCount: value.length } : {}),
      ...(Array.isArray(value) && value.length === 0 ? { responsePreview: "[]" } : {}),
      elapsedMs: Date.now() - startedAt,
      responseBytes: response.body.byteLength,
      stage: "response"
    });
    return value;
  } catch (error) {
    const errorCode = error instanceof Error && /^[A-Z0-9_]{1,100}$/.test(error.message)
      ? error.message
      : "GITHUB_API_REQUEST_FAILED";
    trace.push({
      url: response.url || url,
      statusCode: response.statusCode,
      contentType,
      resultKind: response.statusCode < 200 || response.statusCode >= 300 ? "http_error" : "invalid_json",
      elapsedMs: Date.now() - startedAt,
      responseBytes: response.body.byteLength,
      stage: "response",
      errorCode
    });
    throw error;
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

function formatRelease(owner: string, repo: string, value: unknown, versionLabel = "Release tag"): string {
  if (!isRecord(value)) throw new Error("GITHUB_API_RESPONSE_INVALID");
  const tag = textValue(value.tag_name, 120);
  const title = textValue(value.name, 200) || tag;
  const publishedAt = textValue(value.published_at, 80);
  const htmlUrl = textValue(value.html_url, 500);
  const rawBody = typeof value.body === "string" ? value.body.replace(/\r\n?/g, "\n").trim() : "";
  const body = truncateUtf8(rawBody, 7_000);
  const bodyTruncated = body.length < rawBody.length;
  if (!tag || !publishedAt || !htmlUrl) throw new Error("GITHUB_API_RELEASE_METADATA_INCOMPLETE");
  return [
    `Repository: ${owner}/${repo}`,
    value.prerelease === true
      ? "Record type: GitHub pre-release (not a stable Release)"
      : "Record type: official GitHub Release",
    `${versionLabel}: ${tag}`,
    `Title: ${title}`,
    `Published at: ${publishedAt}`,
    `Draft: ${value.draft === true}`,
    `Pre-release: ${value.prerelease === true}`,
    "Release notes (source body characters: " + rawBody.length + "; truncated: " + (bodyTruncated ? "yes" : "no") + "):",
    body || "(The release has no published release-note body.)",
    `Official source: ${htmlUrl}`
  ].join("\n");
}

async function readTagFallback(
  owner: string,
  repo: string,
  sourceUrl: string,
  signal: AbortSignal | undefined,
  request: JsonRequest,
  trace: GitHubApiRequestTrace[],
  preferredTag?: string
): Promise<{ title: string; text: string }> {
  const tagsValue = await requestJson(apiUrl(owner, repo, "tags?per_page=5"), signal, request, trace);
  if (!Array.isArray(tagsValue)) throw new Error("GITHUB_API_RESPONSE_INVALID");
  const tag = preferredTag
    ? tagsValue.find(item => isRecord(item) && item.name === preferredTag)
    : tagsValue.find(isRecord);
  if (preferredTag && !tag) throw new Error("GITHUB_API_TAG_NOT_FOUND");
  if (tag && typeof tag.name === "string" && isRecord(tag.commit) && typeof tag.commit.sha === "string") {
    const tagName = textValue(tag.name, 120);
    const sha = textValue(tag.commit.sha, 80);
    if (!tagName || !sha) throw new Error("GITHUB_API_RESPONSE_INVALID");
    const commitValue = await requestJson(apiUrl(owner, repo, `commits/${encodeURIComponent(sha)}`), signal, request, trace);
    if (!isRecord(commitValue) || !isRecord(commitValue.commit)) throw new Error("GITHUB_API_RESPONSE_INVALID");
    const commit = commitValue.commit;
    const committer = isRecord(commit.committer) ? commit.committer : {};
    const author = isRecord(commit.author) ? commit.author : {};
    const date = textValue(committer.date ?? author.date, 80);
    const message = textValue(commit.message, 1_600);
    const commitUrl = textValue(commitValue.html_url, 500);
    return {
      title: `${owner}/${repo} · Git tag ${tagName}`,
      text: [
        `Repository: ${owner}/${repo}`,
        "Record type: Git tag returned by GitHub API (not a formal GitHub Release; tag order is not independently verified)",
        `Git tag: ${tagName}`,
        `Tag commit: ${sha}`,
        `Commit date: ${date || "not provided by GitHub API"}`,
        "Commit message:",
        message || "(No commit message returned.)",
        `Tag source: https://github.com/${owner}/${repo}/tree/${encodeURIComponent(tagName)}`,
        `Commit source: ${commitUrl || sourceUrl}`,
        "Release notes: No formal release notes were found in the GitHub Releases API."
      ].join("\n")
    };
  }

  const commitsValue = await requestJson(apiUrl(owner, repo, "commits?per_page=1"), signal, request, trace);
  if (!Array.isArray(commitsValue) || !isRecord(commitsValue[0]) || !isRecord(commitsValue[0].commit)) {
    throw new Error("GITHUB_API_NO_RELEASE_OR_TAG_DATA");
  }
  const latest = commitsValue[0];
  const commit = latest.commit as Record<string, unknown>;
  const committer = isRecord(commit.committer) ? commit.committer : {};
  const author = isRecord(commit.author) ? commit.author : {};
  const date = textValue(committer.date ?? author.date, 80);
  const message = textValue(commit.message, 1_600);
  const commitUrl = textValue(latest.html_url, 500);
  return {
    title: `${owner}/${repo} · latest commit`,
    text: [
      `Repository: ${owner}/${repo}`,
      "Record type: latest Git commit (no release version confirmed)",
      `Commit: ${textValue(latest.sha, 80)}`,
      `Commit date: ${date || "not provided by GitHub API"}`,
      "Commit message:",
      message || "(No commit message returned.)",
      `Official source: ${commitUrl || sourceUrl}`,
      "Release notes: No formal GitHub Release or Git tag was returned."
    ].join("\n")
  };
}

function githubApiReleaseBrowserUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = validatePublicHttpsUrl(rawUrl);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== "api.github.com" || url.hash) return null;
  const segments = url.pathname.split("/").filter(Boolean).map(segment => {
    try { return decodeURIComponent(segment); } catch { return ""; }
  });
  if (segments.length < 4 || segments[0] !== "repos") return null;
  const owner = segments[1];
  const repo = segments[2];
  if (!owner || !repo || !/^[A-Za-z0-9_.-]{1,100}$/.test(owner) ||
      !/^[A-Za-z0-9_.-]{1,100}$/.test(repo) || segments[3] !== "releases") return null;

  let releasePath = "/releases";
  if (segments.length === 5 && segments[4] === "latest") {
    releasePath = "/releases";
  } else if (segments.length === 6 && segments[4] === "tags" && segments[5]) {
    releasePath = "/releases/tag/" + encodeURIComponent(segments[5]);
  } else if (segments.length !== 4) {
    return null;
  }

  const query = [...url.searchParams.entries()];
  if (query.length > 0 &&
      !(segments.length === 4 && query.length === 1 && query[0]?.[0] === "per_page" && query[0]?.[1] === "100")) {
    return null;
  }
  return "https://github.com/" + owner + "/" + repo + releasePath;
}

function parseExactGitHubReleasesApiUrl(rawUrl: string): { url: URL; owner: string; repo: string } | null {
  let url: URL;
  try { url = validatePublicHttpsUrl(rawUrl); } catch { return null; }
  const segments = url.pathname.split("/").filter(Boolean);
  if (url.hostname.toLowerCase() !== "api.github.com" || url.hash || url.username || url.password ||
      segments.length !== 4 || segments[0] !== "repos" || segments[3] !== "releases") return null;
  const owner = segments[1] ?? "";
  const repo = segments[2] ?? "";
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) return null;
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams.entries()) {
    const pattern = key === "per_page" ? /^[1-9]\d{0,2}$/ : /^[1-9]\d{0,6}$/;
    if ((key !== "per_page" && key !== "page") || seen.has(key) || !pattern.test(value)) return null;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || (key === "per_page" && number > 100) || (key === "page" && number > 1_000_000)) return null;
    seen.add(key);
  }
  return { url, owner, repo };
}

async function readExactGitHubReleasesApiUrl(
  parsed: { url: URL; owner: string; repo: string },
  signal: AbortSignal | undefined,
  request: JsonRequest,
  apiRequests: GitHubApiRequestTrace[]
): Promise<GitHubPage> {
  const value = await requestJson(parsed.url.toString(), signal, request, apiRequests);
  if (!Array.isArray(value)) throw new Error("GITHUB_API_RESPONSE_INVALID");
  const allEntries = value.map(item => {
    if (!isRecord(item) || typeof item.draft !== "boolean" || typeof item.prerelease !== "boolean") {
      throw new Error("GITHUB_API_RESPONSE_INVALID");
    }
    const tagName = textValue(item.tag_name, 100);
    const name = textValue(item.name, 120) || null;
    const publishedAt = textValue(item.published_at, 40) || null;
    const htmlUrl = textValue(item.html_url, 300);
    if (!tagName || !htmlUrl) throw new Error("GITHUB_API_RELEASE_METADATA_INCOMPLETE");
    let parsedUrl: URL;
    try { parsedUrl = validatePublicHttpsUrl(htmlUrl); } catch { throw new Error("GITHUB_API_RELEASE_METADATA_INCOMPLETE"); }
    if (parsedUrl.hostname.toLowerCase() !== "github.com" ||
        !parsedUrl.pathname.startsWith(`/${parsed.owner}/${parsed.repo}/releases/tag/`)) {
      throw new Error("GITHUB_API_RELEASE_METADATA_INCOMPLETE");
    }
    return { tag_name: tagName, name, published_at: publishedAt,
      prerelease: item.prerelease, draft: item.draft, html_url: parsedUrl.toString() };
  });
  const entries = allEntries.slice(0, 3);
  const newestByDate = (predicate: (entry: typeof allEntries[number]) => boolean): string | null =>
    [...allEntries].filter(entry => !entry.draft && predicate(entry) && entry.published_at !== null)
      .sort((left, right) => Date.parse(right.published_at!) - Date.parse(left.published_at!))[0]?.tag_name ?? null;
  const evidence = {
    repository: `${parsed.owner}/${parsed.repo}`,
    record_type: "github_releases_api_collection",
    requested_api_url: parsed.url.toString(),
    returned_count: value.length,
    included_count: entries.length,
    entries_truncated: value.length > entries.length,
    latest_stable_tag_within_response: newestByDate(entry => !entry.prerelease),
    latest_prerelease_tag_within_response: newestByDate(entry => entry.prerelease),
    entries
  };
  const text = JSON.stringify(evidence);
  if (Buffer.byteLength(text, "utf8") > 2_700) throw new Error("GITHUB_API_RESULT_TOO_LARGE");
  return {
    url: parsed.url.toString(),
    title: `${parsed.owner}/${parsed.repo} · exact GitHub Releases API response`,
    contentType: "application/vnd.github+json",
    text,
    fetchedAt: new Date().toISOString(),
    sourceType: "github_api",
    apiRequests
  };
}

export async function readGitHubResource(
  rawUrl: string,
  signal?: AbortSignal,
  request: JsonRequest = requestPublicHttps,
  apiRequests: GitHubApiRequestTrace[] = []
): Promise<GitHubPage | null> {
  const exactApiUrl = parseExactGitHubReleasesApiUrl(rawUrl);
  if (exactApiUrl) return readExactGitHubReleasesApiUrl(exactApiUrl, signal, request, apiRequests);

  const apiBrowserUrl = githubApiReleaseBrowserUrl(rawUrl);
  if (apiBrowserUrl) {
    const page = await readGitHubResource(apiBrowserUrl, signal, request, apiRequests);
    if (!page) throw new Error("GITHUB_API_ENDPOINT_NOT_SUPPORTED");
    return { ...page, url: validatePublicHttpsUrl(rawUrl).toString() };
  }

  const parsed = repositoryFromUrl(rawUrl);
  if (!parsed) return null;
  const { url, owner, repo, route } = parsed;
  const [section, detail, value] = route;
  const isReleaseList = section === "releases" && (detail === undefined || detail === "latest");
  const isReleaseTag = section === "releases" && detail === "tag" && Boolean(value);
  const isTagsPage = section === "tags" && detail === undefined;
  const isCommitPage = (section === "commit" || section === "commits") && Boolean(detail);
  if (!isReleaseList && !isReleaseTag && !isTagsPage && !isCommitPage) return null;

  let title: string;
  let text: string;
  if (isReleaseTag) {
    const tagName = value!;
    try {
      const release = await requestJson(
        apiUrl(owner, repo, `releases/tags/${encodeURIComponent(tagName)}`), signal, request, apiRequests
      );
      title = `${owner}/${repo} · release ${tagName}`;
      text = formatRelease(owner, repo, release);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "GITHUB_API_RESOURCE_NOT_FOUND") throw error;
      const fallback = await readTagFallback(owner, repo, url.toString(), signal, request, apiRequests, tagName);
      title = fallback.title;
      text = fallback.text;
    }
  } else if (isCommitPage) {
    const commitValue = await requestJson(
      apiUrl(owner, repo, `commits/${encodeURIComponent(detail!)}`), signal, request, apiRequests
    );
    if (!isRecord(commitValue) || !isRecord(commitValue.commit)) throw new Error("GITHUB_API_RESPONSE_INVALID");
    const commit = commitValue.commit;
    const committer = isRecord(commit.committer) ? commit.committer : {};
    const author = isRecord(commit.author) ? commit.author : {};
    const date = textValue(committer.date ?? author.date, 80);
    const commitUrl = textValue(commitValue.html_url, 500);
    title = `${owner}/${repo} · commit ${textValue(commitValue.sha, 12)}`;
    text = [
      `Repository: ${owner}/${repo}`,
      "Record type: Git commit",
      `Commit: ${textValue(commitValue.sha, 80)}`,
      `Commit date: ${date || "not provided by GitHub API"}`,
      "Commit message:",
      textValue(commit.message, 2_000) || "(No commit message returned.)",
      `Official source: ${commitUrl || url.toString()}`
    ].join("\n");
  } else {
    let latestRelease: unknown = null;
    if (isReleaseList) {
      try {
        latestRelease = await requestJson(apiUrl(owner, repo, "releases/latest"), signal, request, apiRequests);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "GITHUB_API_RESOURCE_NOT_FOUND") throw error;
      }
    }
    if (latestRelease !== null) {
      title = `${owner}/${repo} · latest official release`;
      text = formatRelease(owner, repo, latestRelease, "Latest release");
    } else {
      // A 404 from /releases/latest means there is no latest non-draft,
      // non-prerelease release. Confirm the releases collection before
      // reporting the repository's formal Releases list as empty. Do not
      // substitute a Git tag or commit for a requested Releases page.
      const releasesValue = await requestJson(
        apiUrl(owner, repo, "releases?per_page=100"), signal, request, apiRequests
      );
      if (!Array.isArray(releasesValue)) throw new Error("GITHUB_API_RESPONSE_INVALID");
      if (releasesValue.length === 0) {
        title = `${owner}/${repo} · no GitHub Releases`;
        text = [
          `Repository: ${owner}/${repo}`,
          "Record type: GitHub Releases API collection",
          "Formal GitHub Releases: none",
          "Published stable releases in the returned collection: 0",
          "Published pre-releases in the returned collection: 0",
          "Evidence: GitHub returned an empty releases array ([]) for the official Releases API.",
          "Meaning: this repository has no published GitHub Release entries. Git tags and commits are separate records and are not Releases.",
          `Official source: ${url.toString()}`
        ].join("\n");
      } else {
        const release = releasesValue.find(item =>
          isRecord(item) && item.draft !== true && item.prerelease !== true
        );
        if (!release) {
          const prereleases = releasesValue.filter(item =>
            isRecord(item) && item.draft !== true && item.prerelease === true
          );
          if (prereleases.length > 0) {
            const prereleaseTags = prereleases
              .map(item => isRecord(item) ? textValue(item.tag_name, 120) : "")
              .filter(Boolean)
              .slice(0, 10);
            title = `${owner}/${repo} · no stable GitHub Releases`;
            text = [
              `Repository: ${owner}/${repo}`,
              "Record type: GitHub Releases API collection",
              "Formal stable GitHub Releases: none",
              "Published pre-releases: " + (prereleaseTags.length > 0 ? prereleaseTags.join(", ") : "entries exist; tag names unavailable"),
              "Meaning: pre-releases are published GitHub Release entries, but are not stable Releases and are excluded from the /releases/latest endpoint.",
              `Official source: ${url.toString()}`
            ].join("\n");
          } else {
            title = `${owner}/${repo} · no published GitHub Releases`;
            text = [
              `Repository: ${owner}/${repo}`,
              "Record type: GitHub Releases API collection",
              "Formal GitHub Releases: none published",
              "Evidence: the GitHub Releases API returned entries, but all entries are drafts and are not publicly published Releases.",
              `Official source: ${url.toString()}`
            ].join("\n");
          }
        } else {
          title = `${owner}/${repo} · GitHub Release`;
          text = formatRelease(owner, repo, release, "Latest release");
        }
      }
    }
  }

  return {
    url: url.toString(),
    title,
    contentType: "application/vnd.github+json",
    text: text.slice(0, 9_000),
    fetchedAt: new Date().toISOString(),
    sourceType: "github_api",
    apiRequests
  };
}
