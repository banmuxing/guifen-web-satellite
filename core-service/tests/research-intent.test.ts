import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchTaskContext, classifyResearchIntent } from "../src/model/research-policy.js";

test("forces a direct page read and disables search when the user says not to search", () => {
  const url = "https://example.com/releases";
  const intent = classifyResearchIntent("请读取这个官方页面，只做网页读取和内容核实，不要进行搜索：" + url);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, [url]);
  assert.deepEqual(intent.requiredGitHubApiUrls, []);
});

test("requires both independent evidence types when both are requested", () => {
  const url = "https://github.com/searxng/searxng/releases";
  const intent = classifyResearchIntent("请读取这个官方 GitHub Releases 页面，并核实 GitHub Releases 官方 API：" + url);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, [url]);
  assert.deepEqual(intent.requiredGitHubApiUrls, [url]);
});

test("does not mistake an API-only request for a webpage read", () => {
  const url = "https://github.com/searxng/searxng/releases";
  const intent = classifyResearchIntent("请核实 GitHub Releases 官方 API，不要搜索：" + url);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, []);
  assert.deepEqual(intent.requiredGitHubApiUrls, [url]);
});

test("keeps explicit search available when the user asks to search", () => {
  const intent = classifyResearchIntent("请联网搜索 SearXNG 项目的最新正式 Release");
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, true);
});

test("recognizes English web-search prohibitions", () => {
  const url = "https://example.com/docs";
  const intent = classifyResearchIntent("Read this page, do not use web search: " + url);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, [url]);
});

test("classifies an HTTP page URL as required evidence so Core can report rejection", () => {
  const url = "http://example.com/releases";
  const intent = classifyResearchIntent("请读取这个网页，不要搜索：" + url);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, [url]);
});

test("does not require GitHub API evidence for a page-only Releases request", () => {
  const url = "https://github.com/searxng/searxng/releases";
  const intent = classifyResearchIntent("请读取这个官方 GitHub Releases 页面，只做网页读取，不要搜索：" + url);
  assert.deepEqual(intent.requiredPageUrls, [url]);
  assert.deepEqual(intent.requiredGitHubApiUrls, []);
});


test("classifies an exact GitHub Releases API URL as API evidence, not an HTML page", () => {
  const url = "https://api.github.com/repos/searxng/searxng/releases?per_page=10";
  const intent = classifyResearchIntent("请读取这个官方 API URL，只核实 GitHub Releases API，不要搜索：" + url);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, []);
  assert.deepEqual(intent.requiredGitHubApiUrls, [url]);
});


test("deduplicates repeated explicit source URLs before applying the tool budget", () => {
  const url = "https://example.com/releases";
  const intent = classifyResearchIntent("请读取这两个链接并核实内容，不要搜索：" + url + " " + url);
  assert.deepEqual(intent.requiredPageUrls, [url]);
});


test("routes an explicit api.github.com Releases URL as API evidence without requiring API wording", () => {
  const url = "https://api.github.com/repos/searxng/searxng/releases?per_page=10";
  const intent = classifyResearchIntent("请读取这个官方地址并核实内容：" + url);
  assert.equal(intent.required, true);
  assert.deepEqual(intent.requiredPageUrls, []);
  assert.deepEqual(intent.requiredGitHubApiUrls, [url]);
});

test("requires the model to enumerate GitHub release metadata and distinguish drafts and pre-releases", () => {
  const api = "https://api.github.com/repos/example/project/releases?per_page=10";
  const page = "https://github.com/example/project/releases";
  const intent = classifyResearchIntent("请读取网页并核实 GitHub Releases 官方 API：" + page + " " + api);
  const context = buildResearchTaskContext("请读取网页并核实 GitHub Releases 官方 API：" + page + " " + api, intent);
  assert.ok(context);
  assert.match(context, /必须读取 entries 数组并逐条报告/);
  assert.match(context, /draft=true/);
  assert.match(context, /prerelease=true/);
  assert.match(context, /不得声称它们超出该集合的全局最新值/);
  assert.match(context, /truncated: yes/);
  assert.match(context, /不得因可见摘录没有安全关键词就断言完整正文没有安全修复/);
});
