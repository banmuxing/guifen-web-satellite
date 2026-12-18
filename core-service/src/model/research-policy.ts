import type { ModelCitation, ModelResearchSource } from "./model.types.js";

interface OfficialReleaseIndexRule {
  readonly label: string;
  readonly host: string;
  readonly path: string;
}

const OFFICIAL_RELEASE_INDEX_RULES: readonly OfficialReleaseIndexRule[] = [
  { label: "OpenAI", host: "openai.com", path: "/news/product-releases" }
];

function isRecentReleaseRequest(value: string): boolean {
  const recency = /最近|最新|近期|近来|last\\s+(?:\\d+|three|few)|latest|recent|newest/i.test(value);
  const release = /发布|推出|上线|产品消息|产品更新|新产品|模型消息|release|launch|product\\s+news|announcements?/i.test(value);
  return recency && release;
}

function matchesRule(value: string, rule: OfficialReleaseIndexRule): boolean {
  return new RegExp(rule.label.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&"), "i").test(value);
}

function sourceHasOfficialIndex(urlValue: string, rule: OfficialReleaseIndexRule): boolean {
  try {
    const url = new URL(urlValue);
    return url.protocol === "https:" &&
      (url.hostname === rule.host || url.hostname.endsWith(`.${rule.host}`)) &&
      url.pathname.replace(/\\/$/, "") === rule.path;
  } catch {
    return false;
  }
}

/** Adds a deterministic research contract for supported release-index queries. */
export function buildResearchTaskContext(userText: string): string | null {
  if (!isRecentReleaseRequest(userText)) return null;
  const rule = OFFICIAL_RELEASE_INDEX_RULES.find(item => matchesRule(userText, item));
  if (!rule) {
    return [
      "本轮属于近期产品发布研究任务。",
      "先查找被讨论组织的官方产品发布目录或官方新闻索引，并优先打开该目录。",
      "按目录中的产品实际发布日期排序；媒体报道日期和网页更新时间不得替代产品发布日期。",
      "若没有取得可核对的官方发布目录或等价的一手时间线，不得声称已经确定“最近/最新”名单，必须明确说明排序尚未核实。",
      "只列出本轮证据能支持的产品、日期、功能和适用范围；缺少依据的字段省略或标记未核实。"
    ].join("\\n");
  }
  return [
    `本轮是关于 ${rule.label} 近期产品发布的时间线研究任务，必须执行以下约束：`,
    `首先搜索并打开官方发布目录： https://${rule.host}${rule.path}/`,
    "以该官方目录的实际产品发布日期确定最近项目及排序，不得以搜索摘要的报道日期、页面更新时间或模型记忆替代。",
    "若本轮没有成功取得该官方目录的来源记录，必须明确说明无法确认最近发布顺序；不得把旧产品包装成最新发布。",
    "每条产品的功能、开放范围、价格和性能数字必须有对应官方一手来源；官方目录只用于确定发布顺序，不自动证明所有产品细节。",
    "不要伪造检索词、发布日期或来源链接；只使用供应商本轮实际返回的引用。"
  ].join("\\n");
}

/**
 * Deterministic post-flight guard: for the supported OpenAI release-list task,
 * require the exact official release index to have appeared in this response.
 */
export function buildResearchQualityNotice(
  userText: string,
  citations: readonly ModelCitation[] = [],
  sources: readonly ModelResearchSource[] = []
): string {
  if (!isRecentReleaseRequest(userText)) return "";
  const rule = OFFICIAL_RELEASE_INDEX_RULES.find(item => matchesRule(userText, item));
  if (!rule) return "";
  const hasOfficialIndex = [...citations.map(item => item.url), ...sources.map(item => item.url)]
    .some(url => sourceHasOfficialIndex(url, rule));
  if (hasOfficialIndex) return "";
  return [
    "",
    "",
    "**官方时间线检查：未通过**",
    `本轮没有检索到 ${rule.label} 官方产品发布目录（${rule.host}${rule.path}）。因此，回答中的“最近/最新”排序尚未得到官方时间线确认；即使个别引用 URL 匹配成功，也不能据此认定名单完整或排序正确。请将该排序视为未核实。`
  ].join("\\n");
}
