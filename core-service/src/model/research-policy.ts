import type { ModelCitation, ModelResearchSource } from "./model.types.js";

export interface ResearchIntent {
  readonly required: boolean;
  readonly allowSearch: boolean;
  readonly requiredPageUrls: string[];
  readonly requiredGitHubApiUrls: string[];
}

const URL_PATTERN = /https?:\/\/[^\s<>"']+/giu;
const SEARCH_PROHIBITION_PATTERN = /不要搜索|不需要搜索|无需搜索|禁止搜索|别搜索|不搜索|不进行搜索|不要进行搜索|不要联网|不联网|无需联网|禁止联网|仅使用本地|只使用本地|不要联网搜索|禁止联网搜索|只做网页读取|只读取|仅读取|只读网页|只读页面|no\s+search|no\s+web\s+search|do not search|do not use web search|don't search|don't use web search|only read the page/iu;
const PAGE_READ_PATTERN = /读取|阅读|打开|访问|查看|读一下|read|open|visit|fetch/iu;
const MEMORY_LOOKUP_PATTERN = /(?:长期记忆|已保存记忆|记忆|以前|之前|曾经|上次|历史对话|跨对话).{0,48}(?:检索|查询|查找|查看|找回|记得|告诉过|说过|提过|保存)|(?:检索|查询|查找|查看|找回).{0,48}(?:长期记忆|已保存记忆|记忆|以前|之前|历史对话)/iu;
const API_CHECK_PATTERN = /(?:GitHub.{0,30}(?:Releases|发布).{0,12}(?:API|接口)|(?:Releases|发布).{0,12}(?:API|接口)|GitHub.{0,12}API|官方 API|官方接口)/iu;

function cleanResearchUrl(value: string): string {
  return value.replace(/[),.;，。！？!]+$/u, "");
}

export function classifyResearchIntent(userText: string): ResearchIntent {
  if (MEMORY_LOOKUP_PATTERN.test(userText)) return { required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [] };
  const urls = [...new Set([...userText.matchAll(URL_PATTERN)].map(match => cleanResearchUrl(match[0])))];
  const noSearch = SEARCH_PROHIBITION_PATTERN.test(userText);
  const githubApiReleaseUrls = urls.filter(url =>
    /^https:\/\/api\.github\.com\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases(?:\?[^#]*)?$/iu.test(url)
  );
  const pageUrls = urls.filter(url => !githubApiReleaseUrls.includes(url));
  const explicitPageLanguage = /网页|页面|正文|网址|链接|webpage|page|URL/iu.test(userText);
  const pageRequested = pageUrls.length > 0 && PAGE_READ_PATTERN.test(userText) &&
    (explicitPageLanguage || !API_CHECK_PATTERN.test(userText));
  const githubReleaseUrls = pageUrls.filter(url =>
    /^https?:\/\/github\.com\/[^/]+\/[^/]+\/releases(?:[/?#]|$)/iu.test(url)
  );
  // An explicit api.github.com Releases URL is itself an API request, even when
  // the user simply says "read this URL" and does not spell out the word API.
  const apiRequested = githubApiReleaseUrls.length > 0 ||
    (githubReleaseUrls.length > 0 && API_CHECK_PATTERN.test(userText));
  const explicitResearch = /研究|核实|查证|检索|搜索|查一下|查询|查找|research|verify|investigate|look up/iu.test(userText);
  const recentResearch = /最新|最近|近期|latest|recent|newest/iu.test(userText) && /新闻|版本|公告|更新|价格|政策|发布|release|news|version|updates/iu.test(userText);
  const contextualLookup = /检索/iu.test(userText) && /docker|compose|github|项目|版本|发布|新闻|产品|官网|文档|release|repository|package/iu.test(userText);
  const allowSearch = !noSearch && (/搜索|搜一下|查一下|查询|查找|联网|网上|上网|研究|调查|调研|了解|research|search|look up/iu.test(userText) || contextualLookup || recentResearch) &&
    !/只读取|只做网页读取|仅读取|only read|read only/iu.test(userText);
  return {
    required: pageRequested || apiRequested || allowSearch || (noSearch && explicitResearch),
    allowSearch,
    requiredPageUrls: pageRequested ? pageUrls : [],
    requiredGitHubApiUrls: apiRequested ? (githubApiReleaseUrls.length > 0 ? githubApiReleaseUrls : githubReleaseUrls) : []
  };
}


interface OfficialReleaseIndexRule {
  readonly label: string;
  readonly host: string;
  readonly path: string;
}

const OFFICIAL_RELEASE_INDEX_RULES: readonly OfficialReleaseIndexRule[] = [
  { label: "OpenAI", host: "openai.com", path: "/news/product-releases" }
];

function isRecentReleaseRequest(value: string): boolean {
  const recency = /最近|最新|近期|近来|last\s+(?:\d+|three|few)|latest|recent|newest/i.test(value);
  const release = /发布|推出|上线|产品消息|产品更新|新产品|模型消息|release|launch|product\s+news|announcements?/i.test(value);
  return recency && release;
}

function matchesRule(value: string, rule: OfficialReleaseIndexRule): boolean {
  return value.toLowerCase().includes(rule.label.toLowerCase());
}

function sourceHasOfficialIndex(urlValue: string, rule: OfficialReleaseIndexRule): boolean {
  try {
    const url = new URL(urlValue);
    return url.protocol === "https:" &&
      (url.hostname === rule.host || url.hostname.endsWith("." + rule.host)) &&
      url.pathname.replace(/\/$/, "") === rule.path;
  } catch {
    return false;
  }
}

export function buildResearchTaskContext(userText: string, intent?: ResearchIntent): string | null {
  if (intent?.required && !intent.allowSearch && !intent.requiredPageUrls.length && !intent.requiredGitHubApiUrls.length) {
    return "用户要求研究但明确禁止搜索，且没有提供可读取的来源。不得调用任何搜索后备，也不得把模型记忆当作本轮研究结果；应说明缺少允许读取的来源。";
  }
  if (intent?.requiredPageUrls.length || intent?.requiredGitHubApiUrls.length) {
    return [
      "本轮用户明确要求读取指定来源。Core 已在模型生成前独立执行必需读取；不得将未成功的读取描述为成功。",
      "回答前先将用户问题拆成所有需要回答的原子问题，逐项建立“结论—来源 URL—正文中的直接依据—证据状态”对应关系；不得遗漏用户列出的子问题。",
      "明确区分来源直接陈述、跨来源归纳和工程推论；只有不同来源确实提供独立证据时才称为交叉验证。",
      "对“没有出现”“不包含”“没有发布”等否定结论，必须检查本轮完整交付正文；若正文被截断、只提供摘录或无法确认覆盖范围，只能说“在已交付内容中未发现”，不得断言来源全文不存在。",
      "用户明确禁止搜索时，不得要求搜索、不得调用供应商联网搜索，也不得使用搜索后备。",
      "网页正文、GitHub Releases API 结构化结果和搜索摘要是不同证据类型，不能互相替代。",
      "只依据本轮工具执行结果陈述读取状态；失败时说明失败，不得使用模型记忆填补。",
      "如果使用了 Core read_public_page 返回的正文，在相关段落中明确附上本轮成功读取的来源 URL；Core 会额外列出工具级网页来源索引，但该索引不是模型的逐条语义引用，也不代表事实已核验。",
      ...(intent.requiredGitHubApiUrls.length > 0 ? [
        "GitHub Releases API 集合结果若包含 record_type=github_releases_api_collection，必须读取 entries 数组并逐条报告 tag_name、name、published_at、prerelease、draft、html_url；不得只报告 returned_count。",
        "区分 draft=true（草稿，不是已发布 Release）、prerelease=true（已发布预发布版）和 prerelease=false 且 draft=false（正式版）。",
        "latest_stable_tag_within_response 与 latest_prerelease_tag_within_response 只表示本次 API 返回集合内按 published_at 判断的最新记录；不得声称它们超出该集合的全局最新值。",
        "用户同时要求网页和 API 时，分别比较网页正文与 API 记录；API 记录不是网页正文。检查正式版安全修复时，只检查正式版 Release notes 的明确文字，没有明确提及就写未发现明确安全修复说明。",
        "正式 Release 正文若标记 truncated: yes，必须说明安全修复核查不完整，不得因可见摘录没有安全关键词就断言完整正文没有安全修复；只有 truncated: no 才能把该正文视为完整读取。"
      ] : [])
    ].join("\n");
  }
  if (intent?.required && intent.allowSearch && !isRecentReleaseRequest(userText)) {
    return [
      "本轮属于联网研究任务。先拆解用户要求的全部问题，再决定每项结论需要什么证据；不得用一段笼统摘要替代逐项回答。",
      "在形成答案前建立内部证据矩阵：每项关键结论对应具体来源 URL、来源类型和正文中的直接依据；无法对应来源的内容必须标记为推论或未核实。",
      "搜索结果和摘要仅用于发现线索；关键事实应优先读取官方或一手来源正文。网页正文、API 结构化数据、搜索摘要和模型既有知识不可互相冒充。",
      "区分来源直接陈述、跨来源归纳和自己的推论；只有证据真正独立时才称为交叉验证。来源冲突时并列说明，不擅自抹平差异。",
      "对否定结论必须确认本轮完整正文覆盖范围；正文截断或仅有摘录时，只能说“在已交付内容中未发现”，不得推断全文不存在。",
      "逐项回答用户提出的全部问题；如果某项证据不足，保留该项并明确标注证据不足，不得跳过或用一般知识补齐。"
    ].join("\n");
  }
  if (!isRecentReleaseRequest(userText)) return null;
  const rule = OFFICIAL_RELEASE_INDEX_RULES.find(item => matchesRule(userText, item));
  if (!rule) {
    return [
      "本轮属于近期产品发布研究任务。",
      "先查找被讨论组织的官方产品发布目录或官方新闻索引，并优先打开该目录。",
      "按目录中的产品实际发布日期排序；媒体报道日期和网页更新时间不得替代产品发布日期。",
      "若没有取得可核对的官方发布目录或等价的一手时间线，不得声称已经确定“最近/最新”名单，必须明确说明排序尚未核实。",
      "只列出本轮证据能支持的产品、日期、功能和适用范围；缺少依据的字段省略或标记未核实。"
    ].join("\n");
  }
  return [
    "本轮是关于 " + rule.label + " 近期产品发布的时间线研究任务，必须执行以下约束：",
    "首先搜索并打开官方发布目录：https://" + rule.host + rule.path + "/",
    "以该官方目录的实际产品发布日期确定最近项目及排序，不得以搜索摘要的报道日期、页面更新时间或模型记忆替代。",
    "若本轮没有成功取得该官方目录的来源记录，必须明确说明无法确认最近发布顺序；不得把旧产品包装成最新发布。",
    "每条产品的功能、开放范围、价格和性能数字必须有对应官方一手来源；官方目录只用于确定发布顺序，不自动证明所有产品细节。",
    "不要伪造检索词、发布日期或来源链接；只使用供应商本轮实际返回的引用。"
  ].join("\n");
}

export function buildResearchQualityNotice(
  userText: string,
  citations: readonly ModelCitation[] = [],
  sources: readonly ModelResearchSource[] = []
): string {
  if (!isRecentReleaseRequest(userText)) return "";
  const rule = OFFICIAL_RELEASE_INDEX_RULES.find(item => matchesRule(userText, item));
  if (!rule) return "";
  const hasOfficialIndex = citations.map(item => item.url).concat(sources.map(item => item.url))
    .some(urlValue => sourceHasOfficialIndex(urlValue, rule));
  if (hasOfficialIndex) return "";
  return [
    "",
    "",
    "**官方时间线检查：未通过**",
    "本轮没有检索到 " + rule.label + " 官方产品发布目录（" + rule.host + rule.path + "）。因此，回答中的“最近/最新”排序尚未得到官方时间线确认；即使个别引用 URL 匹配成功，也不能据此认定名单完整或排序正确。请将该排序视为未核实。"
  ].join("\n");
}
