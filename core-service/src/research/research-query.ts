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
  const match = text.match(/^(?:请|麻烦)?(?:帮我)?(?:联网|网上|上网)?(?:搜索|搜一下|查找|检索|研究|调查|调研|了解)(?:一下)?\s*([\s\S]+)$/u) ??
    text.match(/^(?:please\s+)?(?:search|look\s+up|find|research|investigate)\s+(.+)$/iu);
  if (!match?.[1]) return null;
  let query = match[1].split(/[，,。！？!?\n]/u, 1)[0]?.trim() ?? "";
  query = query.replace(/^(?:一下|一下子)\s*/u, "").trim();
  if (!isSafeSearchQuery(query)) return null;
  return query;
}
