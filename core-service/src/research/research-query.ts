const PRIVATE_CONTEXT_MARKERS = /(?:我的|我家|本人|姓名|账号|帳號|密码|密碼|手机号|手機號|电话号码|電話號碼|住址|家庭地址|银行卡|銀行卡|病历|病歷|检查报告|檢查報告|私人聊天|私密信息|社会安全号|身份证号|我在|住在|我的位置|我家附近|my address|my location|my account|my phone number|my email|home address|personal address|near me)/iu;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu;
const PHONE_PATTERN = /(?:\+?\d[\d ()-]{7,}\d)/u;


export function isSafeSearchQuery(value: string): boolean {
  const query = value.trim();
  return query.length > 0 && query.length <= 300 &&
    !PRIVATE_CONTEXT_MARKERS.test(query) &&
    !EMAIL_PATTERN.test(query) &&
    !PHONE_PATTERN.test(query);
}

export function extractExplicitSearchQuery(userText: string): string | null {
  const text = userText.trim();
  if (!isSafeSearchQuery(text)) {
    return null;
  }
  // Natural Chinese requests commonly begin with "我想研究一下如何……".
  // Recognize these explicit first-person research intents so Core can perform
  // its deterministic search path instead of relying on the model to volunteer
  // a function call. Keep the extracted query subject-only and privacy-checked.
  const leadingMatch = text.match(/^(?:(?:我想要|我想|我希望|我需要|想要)\s*)?(?:请|麻烦)?(?:帮我)?(?:联网|网上|上网)?(?:搜索|搜一下|查找|检索|研究|调查|调研|了解)(?:一下)?\s*([\s\S]+)$/u) ??
    text.match(/^(?:please\s+)?(?:search|look\s+up|find|research|investigate)\s+(.+)$/iu);
  const embeddedSearchMatch = text.match(/(?:必须|至少|实际|真实|请|需要).{0,24}(?:联网搜索|搜索|检索|查找资料)\s*([^，,。！？!?\n；;]+)/u);
  const researchQuestion = text.match(/(?:研究问题|研究主题|问题|主题)[：:]\s*([^。！？?\n]+)/u)?.[1]?.trim() ?? "";
  const explicitResearchToolRequest = /(?:必须|至少|实际|真实).{0,24}(?:调用|使用).{0,24}(?:只读研究工具|研究工具|联网工具)/u.test(text);
  const rawQuery = leadingMatch?.[1] ?? embeddedSearchMatch?.[1] ?? (explicitResearchToolRequest ? researchQuestion : "");
  if (!rawQuery) return null;
  let query = rawQuery.split(/[，,。！？!?\n；;]/u, 1)[0]?.trim() ?? "";
  if (researchQuestion && /README/iu.test(text) && /README/iu.test(query)) {
    query = researchQuestion.split(/[？?]/u, 1)[0]?.trim() + " README";
  }
  query = query.replace(/^(?:一下|一下子)\s*/u, "").trim();
  if (!isSafeSearchQuery(query)) return null;
  return query;
}
