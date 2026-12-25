export interface PageProvenanceExecution {
  readonly toolId: string;
  readonly requestedUrl?: string;
  readonly result: {
    readonly ok: boolean;
    readonly error?: string;
    readonly data?: unknown;
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

const SENSITIVE_QUERY_KEY = /(?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|password|passwd|secret|authorization|credential|session|cookie|signature|(^|[_-])sig($|[_-]))/iu;

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    for (const key of new Set(url.searchParams.keys())) {
      if (!SENSITIVE_QUERY_KEY.test(key)) continue;
      const values = url.searchParams.getAll(key);
      url.searchParams.delete(key);
      for (const _value of values) url.searchParams.append(key, "REDACTED");
    }
    return url.toString();
  } catch {
    return null;
  }
}

function hasRedactedQueryValues(value: string): boolean {
  try {
    return [...new URL(value).searchParams.values()].some(item => item === "REDACTED");
  } catch {
    return false;
  }
}

function displayAuditUrl(value: string | null): string {
  if (value === null) return "工具记录未提供有效 HTTPS 地址。";
  return value + (hasRedactedQueryValues(value) ? "（敏感查询参数值已脱敏，非原始完整 URL）" : "");
}

function safeStatus(value: unknown): number | null {
  return Number.isInteger(value) && Number(value) >= 100 && Number(value) <= 599
    ? Number(value)
    : null;
}

/**
 * Detect a request for an auditable page-read trace, not ordinary research.
 * Such answers are rendered from Core's execution record rather than generated
 * by a model that could misstate which fields the tool returned.
 */
export function isPageProvenanceAuditRequest(userText: string): boolean {
  const signals = [
    /最初(?:的)?请求地址|原始(?:的)?(?:请求)?\s*URL|原始请求地址|用户给定\s*URL|requestedUrl/iu,
    /重定向|redirect(?:s|ion)?/iu,
    /每一跳|跳转链|状态码/iu,
    /最终(?:实际)?响应地址|最终 URL|final URL/iu,
    /sourceEvidence|正文.{0,12}(?:属于|归属|来源)/iu
  ];
  return signals.filter(pattern => pattern.test(userText)).length >= 2;
}

/**
 * Produce a deterministic provenance report from the exact Core tool result.
 * Missing fields stay explicitly unknown; an absent redirect array is never
 * interpreted as proof that no redirect occurred.
 */
export function buildPageProvenanceAuditAnswer(
  userText: string,
  executions: readonly PageProvenanceExecution[]
): string | null {
  if (!isPageProvenanceAuditRequest(userText)) return null;
  const pages = executions.filter(item => item.toolId === "read_public_page");
  if (pages.length === 0) return null;

  const sections = pages.map((execution, index) => {
    const data = record(execution.result.data);
    const publicPage = record(data?.publicPage);
    // Prefer the original in-memory tool argument. Persisted diagnostics are already
    // redacted and must never be mistaken for the complete original request URL.
    const requestedUrl = safeHttpsUrl(execution.requestedUrl) ??
      safeHttpsUrl(data?.requestedUrl);
    const finalUrl = safeHttpsUrl(data?.url) ?? safeHttpsUrl(publicPage?.url);
    const statusCode = safeStatus(data?.statusCode) ?? safeStatus(publicPage?.statusCode);
    const rawContentType = typeof data?.rawContentType === "string" ? data.rawContentType :
      typeof publicPage?.rawContentType === "string" ? publicPage.rawContentType : null;
    const contentType = typeof data?.contentType === "string" ? data.contentType :
      typeof publicPage?.contentType === "string" ? publicPage.contentType : null;
    const qualityStatus = typeof publicPage?.qualityStatus === "string" ? publicPage.qualityStatus : null;
    const extractedCharacters = Number.isSafeInteger(publicPage?.extractedCharacters) && Number(publicPage?.extractedCharacters) >= 0
      ? Number(publicPage?.extractedCharacters) : null;
    const redirectsValue = data?.redirects;
    const redirectsKnown = Array.isArray(redirectsValue);
    const redirects = redirectsKnown ? redirectsValue.slice(0, 10) : [];
    const evidence = Array.isArray(data?.sourceEvidence) ? data.sourceEvidence.slice(0, 16) : [];
    const evidenceUrls = [...new Set(evidence.flatMap(item => {
      const url = safeHttpsUrl(record(item)?.url);
      return url ? [url] : [];
    }))];
    const hasBody = typeof data?.text === "string" && data.text.length > 0 &&
      typeof data.contentCharacters === "number" && data.contentCharacters > 0;
    const contentCharacters = typeof data?.contentCharacters === "number" &&
      Number.isSafeInteger(data.contentCharacters) && data.contentCharacters >= 0
      ? data.contentCharacters : null;
    const contentUtf8Bytes = typeof data?.contentUtf8Bytes === "number" &&
      Number.isSafeInteger(data.contentUtf8Bytes) && data.contentUtf8Bytes >= 0
      ? data.contentUtf8Bytes : null;
    const contentSha256 = typeof data?.contentSha256 === "string" &&
      /^[a-f0-9]{64}$/iu.test(data.contentSha256) ? data.contentSha256 : null;
    const contentTruncated = typeof data?.contentTruncated === "boolean"
      ? data.contentTruncated : null;
    const excerptTruncated = typeof data?.excerptTruncated === "boolean"
      ? data.excerptTruncated : null;
    const lines = pages.length > 1 ? ["### 网页读取 " + (index + 1)] : [];

    lines.push(
      "1. **最初请求地址：** " + displayAuditUrl(requestedUrl),
      "2. **是否发生 HTTP 重定向：** " +
        (redirectsKnown ? (redirects.length > 0 ? "是，共 " + redirects.length + " 跳。" : "否；工具明确返回 redirects=[]。")
          : "无法核实；工具结果没有提供 redirects 字段。"),
      "3. **每一跳的状态码和目标地址：**"
    );
    if (!redirectsKnown) {
      lines.push("   - 工具未提供重定向链，不能推断跳转次数或状态码。");
    } else if (redirects.length === 0) {
      lines.push("   - 无；本次工具记录没有 HTTP 重定向。");
    } else {
      for (const [hopIndex, item] of redirects.entries()) {
        const hop = record(item);
        const hopStatus = safeStatus(hop?.statusCode);
        const from = safeHttpsUrl(hop?.from);
        const to = safeHttpsUrl(hop?.to);
        lines.push("   - 第 " + (hopIndex + 1) + " 跳：HTTP " + (hopStatus ?? "未知") +
          "；" + (from ? displayAuditUrl(from) : "起始地址未记录") + " → " + (to ? displayAuditUrl(to) : "目标地址未记录") + "。");
      }
    }
    lines.push(
      "4. **最终实际响应地址：** " + (finalUrl ? displayAuditUrl(finalUrl) : "工具结果未提供有效最终响应地址。") +
        (statusCode === null ? "" : "（HTTP " + statusCode + "）"),
      "   - 最终响应 Content-Type：" + (rawContentType ?? contentType ?? "工具记录未提供。"),
      "5. **正文和 sourceEvidence 实际归属：**"
    );
    if (!execution.result.ok) {
      lines.push("   - 网页读取失败（" + (execution.result.error ?? "未提供错误码") +
        "）；本次没有可确认的成功正文或 sourceEvidence。");
      if (qualityStatus !== null) {
        lines.push("   - 正文质量检查状态：" + qualityStatus + "。");
      }
      if (extractedCharacters !== null) {
        lines.push("   - 正文提取字符数（质量检查前）：" + extractedCharacters + "。");
      }
    } else {
      lines.push("   - 正文：" + (hasBody
        ? (finalUrl ?? "最终响应地址未知") + (contentTruncated === true
          ? "；正文已截断。" : contentTruncated === false
            ? "；正文未截断。" : "；正文截断状态未知。")
        : "未取得可确认的非空正文。"));
      lines.push("   - sourceEvidence.url：" +
        (evidenceUrls.length > 0 ? evidenceUrls.join("；") : "工具结果未提供有效 sourceEvidence URL。"));
      if (finalUrl && evidenceUrls.length > 0) {
        lines.push("   - 正文最终响应地址与 sourceEvidence URL：" +
          (evidenceUrls.includes(finalUrl) ? "一致。" : "不一致；需要进一步审计来源映射。"));
      }
    }
    lines.push(
      "6. **正文完整性指标：**",
      "   - 正文字符数：" + (contentCharacters ?? "未知"),
      "   - UTF-8 字节数：" + (contentUtf8Bytes ?? "未知"),
      "   - 正文 SHA256：" + (contentSha256 ?? "未知"),
      "   - 正文是否截断：" + (contentTruncated === null ? "未知" : contentTruncated ? "是" : "否"),
      "   - 摘录是否截断：" + (excerptTruncated === null ? "未知" : excerptTruncated ? "是" : "否")
    );
    return lines.join("\n");
  });

  return sections.join("\n\n");
}
