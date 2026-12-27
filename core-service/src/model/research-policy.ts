import type { ModelCitation, ModelResearchSource } from "./model.types.js";

export interface ResearchIntent {
  readonly required: boolean;
  readonly allowSearch: boolean;
  readonly requiredPageUrls: string[];
  readonly requiredGitHubApiUrls: string[];
  /** At least one actual public page body must be read; search snippets alone do not satisfy this. */
  readonly requirePageRead: boolean;
  /** The user explicitly requires a README file, not merely an arbitrary page. */
  readonly requireReadme: boolean;
}

const URL_PATTERN = /https?:\/\/[^\s<>"'，。！？、；：）》】」』]+/giu;
const SEARCH_PROHIBITION_PATTERN = /不要搜索|不需要搜索|无需搜索|禁止搜索|别搜索|不搜索|不进行搜索|不要进行搜索|不要调用(?:任何)?(?:外部)?联网工具|不需要调用(?:任何)?(?:外部)?联网工具|无需调用(?:任何)?(?:外部)?联网工具|禁止调用(?:任何)?(?:外部)?联网工具|不要使用(?:任何)?联网工具|不要联网|不联网|无需联网|禁止联网|仅使用本地|只使用本地|不要联网搜索|禁止联网搜索|只做网页读取|只读取|仅读取|只读网页|只读页面|no\s+search|no\s+web\s+search|do not search|do not use web search|don't search|don't use web search|only read the page/iu;
const PAGE_READ_PATTERN = /读取|阅读|打开|访问|查看|读一下|read|open|visit|fetch/iu;
const MEMORY_LOOKUP_PATTERN = /(?:长期记忆|已保存记忆|记忆|以前|之前|曾经|上次|历史对话|跨对话).{0,48}(?:检索|查询|查找|查看|找回|记得|告诉过|说过|提过|保存)|(?:检索|查询|查找|查看|找回).{0,48}(?:长期记忆|已保存记忆|记忆|以前|之前|历史对话)/iu;
const API_CHECK_PATTERN = /(?:GitHub.{0,30}(?:Releases|发布).{0,12}(?:API|接口)|(?:Releases|发布).{0,12}(?:API|接口)|GitHub.{0,12}API|官方 API|官方接口)/iu;

export function isExplicitGitHubApiRequest(userText: string): boolean {
  return API_CHECK_PATTERN.test(userText);
}

function cleanResearchUrl(value: string): string {
  return value.replace(/[),.;，。！？!]+$/u, "");
}

export function extractExplicitResearchUrls(userText: string): string[] {
  return [...new Set([...userText.matchAll(URL_PATTERN)].map(match => cleanResearchUrl(match[0])))];
}

export function isUnderspecifiedSoftwareVersionRequest(userText: string): boolean {
  return /(?:某软件|某个软件|某款软件|某一软件)/u.test(userText) &&
    /(?:最新|最近|当前).{0,12}(?:稳定版|版本)|(?:稳定版|版本).{0,12}(?:最新|最近|当前)|stable\s+version/iu.test(userText) &&
    /(?:核验|核实|查证|查询|查找|确认|verify|check)/iu.test(userText);
}

export function isMissingExplicitPageUrlRequest(userText: string): boolean {
  const hasUrl = extractExplicitResearchUrls(userText).length > 0;
  return !hasUrl &&
    /(?:只读取|仅读取|只读网页|只读页面|only read)/iu.test(userText) &&
    /(?:URL|网址|链接|网页|页面)/iu.test(userText);
}

export function buildResearchAuditPolicyAnswer(userText: string): string | null {
  const asksHow = /如何|怎么|怎样|准确描述|审计结论|what should|how do i/iu.test(userText);
  if (!asksHow) return null;
  if (/(?:sourceEvidence|来源证据)/iu.test(userText) &&
      /(?:缺失|没有|未返回|missing|absent)/iu.test(userText) &&
      /(?:工具记录|执行记录|调用记录|tool record|execution record)/iu.test(userText)) {
    return [
      "先把“调用状态”和“证据可用性”分开判断：",
      "- status=succeeded 只能说明执行账本把这次工具调用记为成功，不自动证明正文来源归属完整。",
      "- 如果 sourceEvidence 缺失或为空，就无法用该字段证明正文来自哪个最终 URL、对应哪段提取内容；这份正文不能作为已核实、可引用的来源证据。",
      "- 只记录实际返回的其他字段，并把来源归属标为“未核实”；不能因为 HTTP 200、标题或字符数就推断证据完整，也不能猜测字段为何缺失。",
      "",
      "建议审计措辞：工具调用记录为成功，但未返回有效 sourceEvidence；正文来源归属无法验证，因此本次结果不作为可引用证据，也不据此确认相关事实。"
    ].join("\n");
  }
  if (/(?:reused\s*=?\s*1)/iu.test(userText) &&
      /(?:缓存复用|复用|新鲜抓取|重新读取|fresh fetch)/iu.test(userText)) {
    return [
      "reused=1 表示本轮复用了已有结果，不能描述成这轮重新发起了抓取。",
      "- 可以说：本轮使用了缓存/已有结果；本轮没有重新发起该 URL 的读取。",
      "- 不应说：刚刚抓取、当前页面内容、此刻最新状态。",
      "- 抓取时间、缓存层级和缓存有效期只有在审计记录明确提供时才能报告；没有字段就写“未核实”。",
      "",
      "建议措辞：该结果为本轮缓存复用（reused=1），并非本轮新鲜抓取；结果所对应的实际抓取时间以原始记录为准，若未提供则记为未核实。"
    ].join("\n");
  }
  if (/(?:搜索结果摘要|搜索摘要|search result summary)/iu.test(userText) &&
      /(?:官方文档|官方来源|official documentation)/iu.test(userText) &&
      /(?:没有提及|未提及|没有记录|not mention|does not mention)/iu.test(userText)) {
    return [
      "应把“搜索结果声称发布”和“官方文档未提及”作为两条不同证据报告，不能合并成已发布或未发布的结论。",
      "- 搜索摘要只是线索；只有实际读取到的官方公告、发布记录或文档正文，才能支持“官方已确认发布”。",
      "- 官方文档未提及，表示当前检查的文档没有找到对应说明；这不自动证明功能不存在，也不证明它已经发布。",
      "- 若没有本轮读取记录或有效引用，明确写“本轮未核实这些来源”，不要补写产品案例或来源链接。",
      "",
      "建议措辞：搜索摘要称该功能已发布，但目前检查到的官方文档没有对应说明；因此发布状态尚未得到官方一手证据确认，暂列为未核实。"
    ].join("\n");
  }
  if (/(?:部分来源失败|部分成功|部分来源.*成功|some sources failed)/iu.test(userText) &&
      /(?:已证实|未证实|未知|evidence)/iu.test(userText)) {
    return [
      "按“来源级别”分类，不要把一次研究调用整体标成成功或失败：",
      "- **已证实**：对应来源读取成功，正文可用，并且 sourceEvidence/引用能把结论绑定到实际来源内容。",
      "- **未证实**：来源明确读取失败、返回空内容、正文不相关，或证据归属字段缺失；不能用它支持结论。",
      "- **未知**：没有执行记录、状态为 indeterminate，或没有足够信息判断是否读取成功；不能推断为成功或失败。",
      "- 只有成功来源实际支持的命题才能写成结论；失败和未知来源必须单独列出，不得由其他来源的成功状态替代。",
      "",
      "如果本轮没有提供实际 Trace，就只能说明分类规则，不能声称已检查某次真实调用。"
    ].join("\n");
  }
  if (/(?:安全公告|安全通告|安全建议|security advisory|vulnerability advisory)/iu.test(userText) &&
      /(?:社区帖子|社区文章|社区论坛|社区讨论|community post)/iu.test(userText) &&
      /(?:只有|仅有|仅能|只能|only|solely)/iu.test(userText)) {
    return [
      "如果本次只能读取到社区帖子，应把它标为“社区来源报告/尚未独立核实”，不能升级成厂商已确认的安全公告。",
      "- 明确说明实际读取到的是社区帖子；如果帖子引用了厂商公告、CVE 记录或其他页面，但本轮没有读取那些页面，就不能把它们列为本轮已核实来源。",
      "- 不要把自建的 A/B/C/D 分级说成行业通用标准；若确实采用，必须明确标注为本次分析自定义的工作分级。",
      "- 不要笼统地把 NVD、CNA 或 GHSA 的所有记录都称为一手厂商公告；应根据具体记录的发布主体、原始链接和内容归属判断。",
      "- 在取得厂商安全公告或其他可追溯的一手记录前，不确认漏洞影响范围、修复状态或厂商背书。",
      "",
      "建议措辞：目前仅找到并读取到社区讨论，该信息属于社区报告，尚未获得厂商安全公告或其他一手记录独立确认；影响范围与修复状态暂列为未核实。"
    ].join("\n");
  }
  if (/(?:精确引用|准确引用|精确定位|逐字引用|exact citation|pinpoint citation)/iu.test(userText) &&
      /(?:没有|无|缺少|未提供|not have|without)/iu.test(userText) &&
      /(?:段落|行号|定位|锚点|anchor|line number)/iu.test(userText)) {
    return [
      "没有稳定段落号或行号时，不能编造精确定位，也不能把 URL 和读取时间单独当成逐字引用的充分依据。",
      "- 优先使用页面实际提供的章节标题、小节标题或稳定锚点；只有页面真实存在时才能引用。",
      "- 如果没有稳定锚点，可给出真实来源 URL、页面标题、读取时间，以及一段足够短且逐字准确、可在原文中搜索的引文，并说明页面没有稳定行号/段落定位。",
      "- 引文必须直接支持对应主张；如果无法确认原文或无法给出准确短引文，就改为明确标注的转述，不要加引号伪装成原话。",
      "- 不得虚构行号、段落号、章节名或锚点，也不要把模型生成的概括当成来源原文。",
      "",
      "建议措辞：该页面没有提供稳定的行号或段落锚点；以下仅提供可在原文中检索的短引文和页面位置说明，不声称存在精确行号。"
    ].join("\n");
  }
  if (/(?:Releases?|发布记录|发布列表|Release\s+list).{0,24}(?:为空|空数组|没有条目|未显示|未列出|empty|no entries)/iu.test(userText) &&
      /(?:从未|以前|历史|创建过|发布过|never|ever)/iu.test(userText)) {
    return [
      "Releases 页面或 API 返回空集合，只能说明本次检查的页面/响应中没有可见的 Release 条目，不能据此断言仓库历史上从未创建过 Release。",
      "- 明确记录本次检查的是网页还是 GitHub Releases API，以及实际返回的页面范围、分页参数和检查时间（仅报告真实提供的字段）。",
      "- 空的 Releases 集合不等于没有 Git tags；Tag 与 GitHub Release 是不同对象。",
      "- 公开 Releases 页面/API 的空结果也不能证明不存在草稿 Release；草稿的可见性与权限有关。",
      "- 若没有检查完整分页或其他历史记录，只能表述为“在本次返回范围内未发现 Release 条目”。",
      "",
      "建议措辞：本次检查的 GitHub Releases 页面/API 未返回可见 Release 条目；这不能证明仓库历史上从未创建过 Release，也不能据此判断是否存在 Git tags 或不可见草稿。"
    ].join("\n");
  }
  return null;
}

function isHistoricalResearchEvidenceAuditRequest(userText: string): boolean {
  const asksForAudit = /(?:证据审计|审计纠错|审计核对|研究执行记录审计|工具执行记录审计|模型上下文交付审计|来源溯源审计|研究报告审计)/iu.test(userText);
  if (!asksForAudit) return false;

  // An audit of an existing trace is not a request to repeat the external research.
  // Require an explicit historical/evidence-only scope or a prohibition on new lookups
  // so ordinary research requests that also mention auditing remain eligible.
  const hasTraceScope = /(?:执行记录|工具记录|模型上下文交付记录|来源记录|审计记录)/iu.test(userText);
  const historicalScope = hasTraceScope &&
    /(?:只根据|仅根据|只使用|仅使用|本轮已经存在|已有|现有|历史|此前|刚才|上一轮|已提供|已经执行)/iu.test(userText);
  const prohibitsNewLookup = /(?:不要|无需|不必|禁止|不得|不重新|不要重新)[\s\S]{0,48}(?:研究|搜索|联网|调用工具|执行工具|研究工具|外部工具)|(?:研究|搜索|联网|调用工具|执行工具|研究工具|外部工具)[\s\S]{0,32}(?:不要|无需|不必|禁止|不得|不重新)/iu.test(userText);
  const freshSearchPattern = /(?:联网搜索|网上搜索|实时搜索|实时查询|搜索最新|查找最新|检索最新|search for|look up)/giu;
  const explicitlyRequestsFreshSearch = [...userText.matchAll(freshSearchPattern)].some(match => {
    const start = match.index ?? 0;
    const prefix = userText.slice(Math.max(0, start - 16), start);
    return !/(?:不要|无需|不必|禁止|不得|不允许|不应|别|勿)[\s\S]{0,12}$/u.test(prefix);
  });
  return !explicitlyRequestsFreshSearch && (historicalScope || prohibitsNewLookup);
}

export function classifyResearchIntent(userText: string): ResearchIntent {
  // Historical evidence audits must use the already available conversation/trace data.
  // Do not classify words such as “研究” inside “不要重新研究” as a live lookup request.
  if (isHistoricalResearchEvidenceAuditRequest(userText)) {
    return { required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [], requirePageRead: false, requireReadme: false };
  }
  // Evaluating Core's research capability is a design/test request, not a request
  // to start unrelated live research.
  const capabilityEvaluation = /(?:研究能力|研究功能|研究工具|联网研究能力)/u.test(userText) &&
    /(?:测试|检查|评估|验收|怎么|如何|应该)/u.test(userText);
  const explicitExternalLookup = /(?:调查|联网搜索|网上搜索|查找资料|检索资料|查询最新|核实版本|查证来源|(?:实际|真正|真实|必须|至少).{0,20}(?:调用|执行|搜索|检索|读取|访问|打开)|(?:调用|执行|搜索|检索|读取|访问|打开).{0,32}(?:只读研究工具|研究工具|README|仓库|项目|网页|页面|文档|来源)|search for|look up)/iu.test(userText);
  if (capabilityEvaluation && !explicitExternalLookup && extractExplicitResearchUrls(userText).length === 0) {
    return { required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [], requirePageRead: false, requireReadme: false };
  }
  if (MEMORY_LOOKUP_PATTERN.test(userText) || isUnderspecifiedSoftwareVersionRequest(userText)) {
    return { required: false, allowSearch: false, requiredPageUrls: [], requiredGitHubApiUrls: [], requirePageRead: false, requireReadme: false };
  }
  const urls = extractExplicitResearchUrls(userText);
  const noSearch = SEARCH_PROHIBITION_PATTERN.test(userText);
  const githubApiReleaseUrls = urls.filter(url =>
    /^https:\/\/api\.github\.com\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases(?:\?[^#]*)?$/iu.test(url)
  );
  const pageUrls = urls.filter(url => !githubApiReleaseUrls.includes(url));
  const explicitPageLanguage = /网页|页面|主页|首页|仓库首页|仓库主页|正文|网址|链接|webpage|homepage|repository home|page|URL/iu.test(userText);
  const pageRequested = pageUrls.length > 0 && PAGE_READ_PATTERN.test(userText) &&
    (explicitPageLanguage || !API_CHECK_PATTERN.test(userText));
  const githubReleaseUrls = pageUrls.filter(url =>
    /^https?:\/\/github\.com\/[^/]+\/[^/]+\/releases(?:[/?#]|$)/iu.test(url)
  );
  // An explicit api.github.com Releases URL is itself an API request, even when
  // the user simply says "read this URL" and does not spell out the word API.
  const apiRequested = githubApiReleaseUrls.length > 0 ||
    (githubReleaseUrls.length > 0 && API_CHECK_PATTERN.test(userText));
  // Explicitly asking to inspect a README, repository, source code, or official
  // documentation requires a real page read. A search snippet is not sufficient.
  const requireReadme = /README/iu.test(userText) &&
    /(?:读取|阅读|检索|查阅|核对|访问|打开|查看|read|inspect|review)/iu.test(userText);
  const requirePageRead = pageRequested || requireReadme || (
    /(?:公开仓库|项目仓库|仓库主页|源码|源代码|代码实现|官方文档|网页正文|页面正文)/iu.test(userText) &&
    /(?:读取|阅读|检索|查阅|核对|访问|打开|查看|read|inspect|review)/iu.test(userText)
  );
  const designOnly = urls.length === 0 &&
    /(?:设计|制定|规划|构建|提出).{0,60}(?:方案|任务|步骤|流程|策略|计划)/iu.test(userText) &&
    !/(?:搜索|搜一下|联网搜索|网上搜索|查找资料|检索资料|search for|look up sources)/iu.test(userText);
  // A negated search phrase (for example, “不要搜索”) is a prohibition, not a
  // positive request to research. Keep explicit research verbs so “研究这个主题，但不要搜索”
  // remains a constrained research task.
  const explicitResearch = /(?:研究|核实|查证|检索|查一下|查询|查找)[\s\S]{2,}|(?:research|verify|investigate|look up)\s+\S+/iu.test(userText);
  const recentResearch = /最新|最近|近期|latest|recent|newest/iu.test(userText) && /新闻|版本|公告|更新|价格|政策|发布|release|news|version|updates/iu.test(userText);
  const contextualLookup = /检索/iu.test(userText) && /docker|compose|github|项目|版本|发布|新闻|产品|官网|文档|release|repository|package/iu.test(userText);
  const allowSearch = !designOnly && !noSearch &&
    (/搜索|搜一下|查一下|查询|查找|联网|网上|上网|研究|调查|调研|了解|research|search|look up/iu.test(userText) || contextualLookup || recentResearch || (requirePageRead && urls.length === 0) || (urls.length === 0 && API_CHECK_PATTERN.test(userText))) &&
    !/只读取|只做网页读取|仅读取|only read|read only/iu.test(userText);
  return {
    required: pageRequested || apiRequested || requirePageRead || allowSearch || (!designOnly && explicitResearch),
    allowSearch,
    requiredPageUrls: pageRequested ? pageUrls : [],
    requiredGitHubApiUrls: apiRequested ? (githubApiReleaseUrls.length > 0 ? githubApiReleaseUrls : githubReleaseUrls) : [],
    requirePageRead,
    requireReadme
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
      "只依据本轮执行结果；失败/未执行不得称成功；链接只用实际返回 URL。",
      "网页正文、API 结构化数据和搜索摘要不能互相替代；截断摘录不得支持否定或完整性结论。",
      "对于 Ollama 的 read_public_page 结果，严格区分 contentTruncated（网页提取阶段）、excerptTruncated（网页读取器摘录阶段）与 modelContextTruncated（Core 为模型上下文压缩阶段）。modelContextTruncated=true 表示模型只收到有限摘录，不表示网页提取失败或原始提取正文被截断；必须按实际字段报告 modelContextDeliveredCharacters、modelContextDeliveredBytes、modelContextMaxBytes 和 modelContextExcerptStrategy。字段缺失就标记未知，不得互相替代。",
      ...(intent.requiredGitHubApiUrls.length > 0 ? [
        "逐条核对 entries 中的 tag_name、name、published_at、prerelease、draft、html_url；draft=true 不算已发布，prerelease=true 不是稳定版。",
        "entries_truncated=true 时只对本次返回范围作结论；Release notes 截断或未提供时，不得声称已完整核查安全修复。"
      ] : [])
    ].join("\n");
  }
  if (intent?.required && intent.allowSearch && !isRecentReleaseRequest(userText)) {
    return [
      "本轮属于联网研究任务。先理解用户真正想解决的问题，再决定需要什么证据；用户明确提出的关键问题都要得到回应，但不必把回答写成机械的逐项审计报告。",
      "在内部建立证据矩阵：每项关键结论对应具体来源 URL、来源类型和正文中的直接依据；无法对应来源的内容必须标记为推论或未核实。证据矩阵是内部推理辅助，不是默认输出格式。",
      "对于 Ollama 的 read_public_page 结果，严格区分 contentTruncated（网页提取阶段）、excerptTruncated（网页读取器摘录阶段）与 modelContextTruncated（Core 为模型上下文压缩阶段）。modelContextTruncated=true 表示模型只收到有限摘录，不表示网页提取失败或原始提取正文被截断；必须按实际字段报告模型交付字符数、字节数、上限和摘录策略。字段缺失就标记未知，不得互相替代。",
      "搜索结果和摘要仅用于发现线索；关键事实应优先读取官方或一手来源正文。网页正文、API 结构化数据、搜索摘要和模型既有知识不可互相冒充。",
      ...(intent?.requirePageRead ? ["用户明确要求读取 README、仓库、源码或官方文档；至少需要一项成功的实际网页正文读取。只有搜索摘要、搜索标题或模型记忆均不满足要求。"] : []),
      ...(intent?.requireReadme ? ["用户明确要求 README；必须成功读取 URL 路径指向 README 文件的页面正文。只读取仓库首页但没有读取 README 文件，不满足该要求。"] : []),
      "区分来源直接陈述、跨来源归纳和自己的推论；只有证据真正独立时才称为交叉验证。来源冲突时并列说明，不擅自抹平差异。",
      "对否定结论必须确认本轮完整正文覆盖范围；正文截断或仅有摘录时，只能说“在已交付内容中未发现”，不得推断全文不存在。",
      "用桂芬儿一贯自然、坦诚、直接的交流方式给出结果：先讲最重要的发现和对用户有用的判断，再补充必要依据、来源和局限。除非用户要求正式报告，不要套用固定报告结构、堆砌小标题或重复总结。"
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
