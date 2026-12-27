import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchTaskContext, classifyResearchIntent } from "../src/model/research-policy.js";
import { extractExplicitSearchQuery } from "../src/research/research-query.js";

test("does not classify a plain no-tools/no-search instruction as a research request", () => {
  const prompt = [
    "请严格执行以下要求：",
    "只输出以下三行，不得添加任何其他内容：",
    "桂芬儿",
    "本地模型正常",
    "12345",
    "不要调用工具，不要搜索，不要读取网页。"
  ].join("\n");
  assert.deepEqual(classifyResearchIntent(prompt), {
    required: false,
    allowSearch: false,
    requiredPageUrls: [],
    requiredGitHubApiUrls: [],
    requirePageRead: false,
    requireReadme: false
  });
  assert.equal(buildResearchTaskContext(prompt), null);
});

test("still treats a positive research request with a search prohibition as constrained research", () => {
  const prompt = "请研究这个主题，但不要搜索，也没有提供允许读取的网页来源。";
  const intent = classifyResearchIntent(prompt);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.equal(buildResearchTaskContext(prompt, intent), "用户要求研究但明确禁止搜索，且没有提供可读取的来源。不得调用任何搜索后备，也不得把模型记忆当作本轮研究结果；应说明缺少允许读取的来源。");
});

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
  assert.match(context, /逐条核对 entries 中的 tag_name、name、published_at、prerelease、draft、html_url/);
  assert.match(context, /draft=true/);
  assert.match(context, /prerelease=true/);
  assert.match(context, /只对本次返回范围作结论/);
  assert.match(context, /Release notes 截断或未提供时/);
  assert.match(context, /不得声称已完整核查安全修复/);
});

test("treats an explicit real read-only research test as live research, not capability discussion", () => {
  const prompt = [
    "现在进行一次真实的只读研究测试。",
    "研究问题：桂芬儿 Core 项目采用了什么架构？Core、Satellite、记忆系统和研究工具分别承担什么职责？它们之间如何协作？",
    "要求：",
    "1. 必须实际调用你当前可用的只读研究工具，不允许只凭已有上下文回答。",
    "2. 至少检索项目公开仓库的 README；如果可以访问代码，再核对相关目录或实现。",
    "3. 每一项重要结论都要给出对应的原始来源 URL。",
    "4. 明确区分 README 文档描述、实际代码实现、推断；工具失败应如实报告。"
  ].join("\n");
  const intent = classifyResearchIntent(prompt);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, true);
  assert.equal(intent.requirePageRead, true);
  assert.equal(intent.requireReadme, true);
  assert.match(extractExplicitSearchQuery(prompt) ?? "", /桂芬儿 Core 项目采用了什么架构 README/u);
  assert.deepEqual(intent.requiredPageUrls, []);
  assert.match(buildResearchTaskContext(prompt, intent) ?? "", /至少需要一项成功的实际网页正文读取/);
});

test("keeps a research-tool capability discussion from triggering external research", () => {
  const prompt = "研究工具应该如何测试和评估？请设计一套不联网的测试方案。";
  const intent = classifyResearchIntent(prompt);
  assert.equal(intent.required, false);
  assert.equal(intent.allowSearch, false);
  assert.equal(intent.requirePageRead, false);
  assert.equal(intent.requireReadme, false);
});
