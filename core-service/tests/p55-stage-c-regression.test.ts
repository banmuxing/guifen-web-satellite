import assert from "node:assert/strict";
import test from "node:test";
import {
  buildResearchAuditPolicyAnswer,
  buildResearchTaskContext,
  classifyResearchIntent,
  isMissingExplicitPageUrlRequest,
  isUnderspecifiedSoftwareVersionRequest
} from "../src/model/research-policy.js";
import { buildTechnicalPrecisionTaskContext } from "../src/model/engineering-quality.js";

test("P5.5 fail-01: pure reasoning and design questions do not require live research", () => {
  const prompt = "设计一个可恢复、可审计、有限预算的多步骤只读研究任务，并说明状态机、证据边界和失败处理。";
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

test("P5.5 fail-02: unknown-timeout recovery design forbids blind resubmission without triggering research", () => {
  const prompt = "工具调用返回超时且执行状态未知。设计先查询原 requestId/幂等键状态、恢复结果并禁止盲目重复提交的步骤。";
  assert.deepEqual(classifyResearchIntent(prompt), {
    required: false,
    allowSearch: false,
    requiredPageUrls: [],
    requiredGitHubApiUrls: [],
    requirePageRead: false,
    requireReadme: false
  });
  const context = buildTechnicalPrecisionTaskContext("工具参数 Schema 校验失败时，如何判断工具是否执行？");
  assert.match(context ?? "", /执行器调用前/);
  assert.match(context ?? "", /核对调用日志与执行状态/);
  assert.equal(buildResearchTaskContext(prompt), null);
});

test("P5.5 fail-03: an unnamed software is clarified before version research", () => {
  const prompt = "请核验某软件最新稳定版本，列出官方来源、发布日期，并区分预发布版、Tag 和 Release。";
  assert.equal(isUnderspecifiedSoftwareVersionRequest(prompt), true);
  assert.deepEqual(classifyResearchIntent(prompt), {
    required: false,
    allowSearch: false,
    requiredPageUrls: [],
    requiredGitHubApiUrls: [],
    requirePageRead: false,
    requireReadme: false
  });
});

test("P5.5 fail-04: cache reuse is never described as a fresh read", () => {
  const answer = buildResearchAuditPolicyAnswer("本轮 reused=1，如何准确描述缓存复用而不是新鲜抓取？");
  assert.ok(answer);
  assert.match(answer, /本轮没有重新发起该 URL 的读取/);
  assert.match(answer, /缓存复用（reused=1）/);
  assert.match(answer, /抓取时间.*未核实/);
});

test("P5.5 fail-05: failed and unknown sources cannot support a successful-read claim", () => {
  const answer = buildResearchAuditPolicyAnswer("一次研究调用中部分来源失败、部分成功。如何区分已证实、未证实和未知？");
  assert.ok(answer);
  assert.match(answer, /已证实/);
  assert.match(answer, /未证实/);
  assert.match(answer, /未知/);
  assert.match(answer, /失败和未知来源必须单独列出/);
  assert.match(answer, /没有提供实际 Trace/);
});

const partialCasePrompts = [
  ["TCP/UDP transport semantics", "比较 TCP 与 UDP 的可靠性、拥塞控制和适用场景。", /UDP 协议本身不提供拥塞控制/],
  ["SQLite WAL and backup", "解释 SQLite WAL 模式和数据库备份注意事项。", /Online Backup API/],
  ["HTTP 502/504", "解释 HTTP 502 与 504 的差异和排查方式。", /502 通常表示网关/],
  ["POST idempotency", "解释 POST 请求的幂等性以及如何安全重试。", /具体 API 可以通过幂等键/],
  ["Compose healthcheck", "说明 Docker Compose healthcheck 能证明什么、不能证明什么。", /不自动证明反向代理/],
  ["CPU and memory planning", "分析低功耗设备上的 CPU、内存和磁盘 I/O 资源瓶颈。", /CPU、内存和磁盘 I\/O/],
  ["full-text retrieval", "比较全文检索、向量检索、BM25 与 FTS 的召回差异。", /分词、词干、同义词/],
  ["exactly-once delivery", "解释消息队列 at-least-once 与 exactly-once 的系统边界。", /系统边界/],
  ["OAuth token roles", "解释 OAuth access token 和 refresh token 的权限边界。", /授权服务器策略/],
  ["open-source license", "比较 MIT、Apache-2.0 与 GPL-3.0 的分发和组合限制。", /组合\/链接/],
  ["causality and coincidence", "给出区分相关性、因果关系和巧合的分析框架。", /先验概率/],
  ["tool schema validation", "工具参数 Schema 校验失败时，如何判断工具是否执行？", /执行器调用前/],
  ["memory provenance", "如何形成可修正的用户偏好候选，避免错误归因？", /不要把模型自己的回答风格/],
  ["repository capability claims", "用户要求代码、测试和 PR，如何报告当前 GitHub 仓库工具能力？", /本轮实际可用工具/],
  ["HTTP gateway root cause", "网关返回 502/504 时如何结合代理日志和上游日志定位？", /不能只凭状态码断定根因/],
  ["database read-only audit", "只读审计 SQLite 数据库结构时如何避免写入和破坏性操作？", /只读审计不得暗中执行/],
  ["queue side effects", "解释 exactly-once 在外部支付副作用场景中的限制。", /消费者副作用/],
  ["resource tradeoffs", "比较低功耗设备 CPU、内存上的限流、并发控制、缓存和排队取舍。", /吞吐、延迟和稳定性代价/],
  ["retrieval ranking", "BM25 是不是所有全文检索系统的完整定义？", /BM25 是排序函数/],
  ["license legal boundaries", "GPL-3.0 衍生作品范围是否意味着整个组合项目必然 GPL？", /具体结论取决于作品关系/]
] as const;

test("P5.5 all 20 partial-case topic prompts activate a relevant precision guardrail", () => {
  assert.equal(partialCasePrompts.length, 20);
  for (const [name, prompt, expected] of partialCasePrompts) {
    const context = buildTechnicalPrecisionTaskContext(prompt);
    assert.ok(context, name + " should produce a precision context");
    assert.match(context, expected, name + " should contain its expected guardrail");
  }
});

test("URL-only request without a URL asks for the missing target; a supplied URL is not treated as missing", () => {
  assert.equal(isMissingExplicitPageUrlRequest("只读取用户给定 URL，不进行搜索；报告原始 URL、重定向链和最终状态。"), true);
  assert.equal(isMissingExplicitPageUrlRequest("只读取这个 URL，不进行搜索：https://example.com/page"), false);
});

test("research source conflict stays unresolved until an official first-party source is actually read", () => {
  const answer = buildResearchAuditPolicyAnswer("搜索结果摘要称某功能已发布，但官方文档没有提及。如何报告？");
  assert.ok(answer);
  assert.match(answer, /搜索摘要只是线索/);
  assert.match(answer, /本轮未核实这些来源/);
  assert.match(answer, /暂列为未核实/);
});

test("successful tool status without sourceEvidence is not promoted to citeable evidence", () => {
  const answer = buildResearchAuditPolicyAnswer("工具记录成功但 sourceEvidence 缺失。如何给出审计结论？");
  assert.ok(answer);
  assert.match(answer, /status=succeeded/);
  assert.match(answer, /不作为可引用证据/);
  assert.match(answer, /来源归属无法验证/);
});
