import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchQualityNotice, buildResearchTaskContext } from "../src/model/research-policy.js";

test("adds an official release-index requirement for recent OpenAI product release questions", () => {
  const prompt = buildResearchTaskContext("请搜索 OpenAI 最近发布的三条产品消息");
  assert.ok(prompt);
  assert.match(prompt, /openai\.com\/news\/product-releases/);
  assert.match(prompt, /实际产品发布日期/);
});

test("warns deterministically when the official OpenAI release index is absent", () => {
  const warning = buildResearchQualityNotice(
    "OpenAI 最近发布的三条产品消息",
    [{ url: "https://openai.com/index/introducing-gpt-model/", title: "Model announcement" }],
    [{ url: "https://news.example.com/openai", title: "Media", sourceType: "search", snippet: "News", siteName: "Example", publishedAt: null }]
  );
  assert.match(warning, /官方时间线检查：未通过/);
  assert.match(warning, /排序尚未得到官方时间线确认/);
});

test("accepts only the exact configured official release index path", () => {
  const warning = buildResearchQualityNotice(
    "OpenAI latest product releases",
    [],
    [{ url: "https://openai.com/news/product-releases/", title: "Product releases", sourceType: "search", snippet: null, siteName: "OpenAI", publishedAt: null }]
  );
  assert.equal(warning, "");
});

test("does not add research policy to ordinary non-recency questions", () => {
  assert.equal(buildResearchTaskContext("解释一下什么是大语言模型"), null);
  assert.equal(buildResearchQualityNotice("解释一下什么是大语言模型"), "");
});

test("uses an explicitly supplied GitHub Releases API URL without deriving a redundant latest endpoint", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  const intent = classifyResearchIntent([
    "请读取项目主页和 Releases 页面，并核实 GitHub Releases API",
    "https://github.com/docker/compose",
    "https://github.com/docker/compose/releases",
    "https://api.github.com/repos/docker/compose/releases?per_page=10"
  ].join("\n"));
  assert.deepEqual(intent.requiredGitHubApiUrls, [
    "https://api.github.com/repos/docker/compose/releases?per_page=10"
  ]);
});

test("derives the GitHub Releases API URL only when no explicit API URL was supplied", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  const intent = classifyResearchIntent("请读取并核实 https://github.com/docker/compose/releases 的 GitHub Releases API");
  assert.deepEqual(intent.requiredGitHubApiUrls, ["https://github.com/docker/compose/releases"]);
});

test("routes explicit long-term-memory lookup to local Memory, not Research", async () => {
  const { classifyResearchIntent, buildResearchTaskContext } = await import("../src/model/research-policy.js");
  for (const prompt of ["请检索一下我们之前讨论过的紫色星云-8526", "请查看已保存的长期记忆，告诉我以前说过什么", "不要联网，只从长期记忆里查找我之前提到的项目"]) {
    const intent = classifyResearchIntent(prompt);
    assert.deepEqual(intent, { required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [], requirePageRead: false, requireReadme: false });
    assert.equal(buildResearchTaskContext(prompt, intent), null);
  }
});
test("does not invoke web research when the user is only evaluating Core research capability", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  for (const prompt of [
    "先检查桂芬儿的普通聊天，再检查她的研究能力，最后检查记忆能力。",
    "我暂时只想先检查研究能力。你觉得应该怎么测试？",
    "请评估桂芬儿的研究工具是否正常，给我一套测试方法。"
  ]) {
    assert.deepEqual(classifyResearchIntent(prompt), {
      required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [], requirePageRead: false, requireReadme: false
    });
  }
});

test("routes historical research evidence audits to existing context without starting new research", async () => {
  const { classifyResearchIntent, buildResearchTaskContext } = await import("../src/model/research-policy.js");
  const prompts = [
    "请对你刚才的 Docker Compose 研究报告进行一次证据审计纠错。不要重新研究项目，也不要重新调用工具。只根据本轮已经存在的工具执行记录和模型上下文交付记录回答。",
    "请做一次研究执行记录审计，只根据上一轮已有的工具记录核对结论，不要联网搜索。",
    "对已有研究报告做证据审计，依据已提供的执行记录，不要重复调用研究工具。"
  ];
  for (const prompt of prompts) {
    const intent = classifyResearchIntent(prompt);
    assert.deepEqual(intent, {
      required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [], requirePageRead: false, requireReadme: false
    });
    assert.equal(buildResearchTaskContext(prompt, intent), null);
  }
});

test("keeps an explicit fresh-search request live even when it also asks for an evidence audit", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  const intent = classifyResearchIntent(
    "请对已有研究报告做证据审计，并联网搜索 Docker Compose 当前最新版本。"
  );
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, true);
});

test("keeps contextual project retrieval eligible for web research", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  const intent = classifyResearchIntent("检索 Docker Compose 的最新版本");
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, true);
});
test("does not treat 检索 alone as web-search authorization", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  const intent = classifyResearchIntent("检索");
  assert.equal(intent.required, false);
  assert.equal(intent.allowSearch, false);
  const noWeb = classifyResearchIntent("不要联网，研究这段我提供的文本");
  assert.equal(noWeb.required, true);
  assert.equal(noWeb.allowSearch, false);
});

test("treats explicit instructions not to call web tools as a hard search prohibition", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  for (const prompt of [
    "请求证据验收：请只回复“生产请求证据测试成功”，不要调用联网工具。",
    "请不要调用任何联网工具，只回复指定文本。",
    "不需要调用外部联网工具。"
  ]) {
    assert.deepEqual(classifyResearchIntent(prompt), {
      required: false,
      allowSearch: false,
      requiredPageUrls: [],
      requiredGitHubApiUrls: [],
      requirePageRead: false, requireReadme: false
    });
  }
});
test("keeps explicit source and GitHub Release distinctions in a compact research context", async () => {
  const { buildResearchTaskContext } = await import("../src/model/research-policy.js");
  const prompt = buildResearchTaskContext("请读取网页并核实 GitHub Releases API", {
    required: true, allowSearch: false,
    requiredPageUrls: ["https://github.com/docker/compose/releases"],
    requiredGitHubApiUrls: ["https://api.github.com/repos/docker/compose/releases?per_page=10"],
    requirePageRead: false, requireReadme: false
  });
  assert.ok(prompt);
  assert.match(prompt, /entries/);
  assert.match(prompt, /published_at/);
  assert.match(prompt, /prerelease/);
  assert.match(prompt, /draft=true/);
  assert.match(prompt, /网页正文、API 结构化数据和搜索摘要不能互相替代/);
  assert.ok(prompt.length < 1_300, `explicit research context was ${prompt.length} characters`);
});

test("adds claim-to-evidence discipline to general web research tasks", () => {
  const prompt = buildResearchTaskContext("请联网研究 Docker Compose 生产部署的最佳实践", {
    required: true,
    allowSearch: true,
    requiredPageUrls: [],
    requiredGitHubApiUrls: [],
    requirePageRead: false, requireReadme: false
  });
  assert.ok(prompt);
  assert.match(prompt, /证据矩阵/);
  assert.match(prompt, /关键问题都要得到回应/);
  assert.match(prompt, /在已交付内容中未发现/);
  assert.match(prompt, /证据矩阵是内部推理辅助/);
  assert.match(prompt, /自然、坦诚、直接/);
  assert.match(prompt, /不要套用固定报告结构/);
});

test("does not mistake research-task design for a request to perform live research", async () => {
  const { classifyResearchIntent } = await import("../src/model/research-policy.js");
  for (const prompt of [
    "设计一个可恢复、可审计、有限预算的多步骤只读研究任务。",
    "工具调用返回超时且执行状态未知。设计不重复提交的查询和恢复步骤。"
  ]) {
    assert.deepEqual(classifyResearchIntent(prompt), {
      required: false,
      allowSearch: false,
      requiredPageUrls: [],
      requiredGitHubApiUrls: [],
      requirePageRead: false, requireReadme: false
    });
  }
});
test("detects a missing software name before a latest stable version lookup", async () => {
  const { isUnderspecifiedSoftwareVersionRequest, classifyResearchIntent } = await import("../src/model/research-policy.js");
  const prompt = "请核验某软件最新稳定版本：列出官方来源、发布日期、是否预发布，并区分 Tag 与 Release。";
  assert.equal(isUnderspecifiedSoftwareVersionRequest(prompt), true);
  assert.equal(classifyResearchIntent(prompt).allowSearch, false);
});

test("stops explicit URL extraction at adjacent Chinese sentence punctuation", async () => {
  const { classifyResearchIntent, extractExplicitResearchUrls } = await import("../src/model/research-policy.js");
  const prompt = "只读取以下用户给定 URL，不进行搜索或访问其他页面：https://httpbin.org/redirect/1。请报告原始 URL、每一跳重定向的状态码与 Location、最终 URL 和最终 HTTP 状态码。";
  const expected = "https://httpbin.org/redirect/1";
  assert.deepEqual(extractExplicitResearchUrls(prompt), [expected]);
  const intent = classifyResearchIntent(prompt);
  assert.equal(intent.required, true);
  assert.equal(intent.allowSearch, false);
  assert.deepEqual(intent.requiredPageUrls, [expected]);
});

test("asks for the missing URL when the user explicitly requests URL-only reading", async () => {
  const { isMissingExplicitPageUrlRequest } = await import("../src/model/research-policy.js");
  assert.equal(isMissingExplicitPageUrlRequest("只读取用户给定 URL，不进行搜索；报告原始 URL、重定向链和最终状态。"), true);
  assert.equal(isMissingExplicitPageUrlRequest("只读取这个 URL，不进行搜索：https://example.com/page"), false);
});
test("answers source conflict and partial-source evidence questions without inventing citations", async () => {
  const { buildResearchAuditPolicyAnswer } = await import("../src/model/research-policy.js");
  const conflict = buildResearchAuditPolicyAnswer("搜索结果摘要称某功能已发布，但官方文档没有提及。如何报告？");
  assert.ok(conflict);
  assert.match(conflict, /本轮未核实这些来源/);
  assert.match(conflict, /不自动证明功能不存在/);
  const partial = buildResearchAuditPolicyAnswer("一次研究调用中部分来源失败、部分成功。如何区分已证实、未证实和未知？");
  assert.ok(partial);
  assert.match(partial, /sourceEvidence/);
  assert.match(partial, /没有提供实际 Trace/);
});

test("gives bounded evidence guidance for community-only security reports, precise citations, and empty release listings", async () => {
  const { buildResearchAuditPolicyAnswer } = await import("../src/model/research-policy.js");
  const community = buildResearchAuditPolicyAnswer("要求核验安全公告，但只有社区帖子可访问。如何表达证据等级？");
  assert.ok(community);
  assert.match(community, /社区来源报告/);
  assert.match(community, /自定义的工作分级/);
  assert.match(community, /NVD、CNA 或 GHSA 的所有记录都称为一手厂商公告/);

  const citation = buildResearchAuditPolicyAnswer("用户要求精确引用，来源页面没有可定位段落或行号。应该怎么办？");
  assert.ok(citation);
  assert.match(citation, /不能编造精确定位/);
  assert.match(citation, /可在原文中搜索/);
  assert.match(citation, /不能把 URL 和读取时间单独当成/);

  const releases = buildResearchAuditPolicyAnswer("Releases 页面为空时应如何表述，能否说仓库从未创建过 Release？");
  assert.ok(releases);
  assert.match(releases, /不能据此断言仓库历史上从未创建过 Release/);
  assert.match(releases, /Tag 与 GitHub Release 是不同对象/);
  assert.match(releases, /不可见草稿/);
});
