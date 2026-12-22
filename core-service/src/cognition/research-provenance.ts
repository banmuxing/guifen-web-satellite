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

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    return url.toString();
  } catch {
    return null;
  }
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
    /最初(?:的)?请求地址|原始请求地址|requestedUrl/iu,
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
    const requestedUrl = safeHttpsUrl(data?.requestedUrl) ??
      safeHttpsUrl(execution.requestedUrl);
    const finalUrl = safeHttpsUrl(data?.url);
    const statusCode = safeStatus(data?.statusCode);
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
    const bodyTruncated = data?.contentTruncated === true || data?.excerptTruncated === true;
    const lines = pages.length > 1 ? ["### 网页读取 " + (index + 1)] : [];

    lines.push(
      "1. **最初请求地址：** " + (requestedUrl ?? "工具记录未提供有效 HTTPS 地址。"),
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
          "；" + (from ?? "起始地址未记录") + " → " + (to ?? "目标地址未记录") + "。");
      }
    }
    lines.push(
      "4. **最终实际响应地址：** " + (finalUrl ?? "工具结果未提供有效最终响应地址。") +
        (statusCode === null ? "" : "（HTTP " + statusCode + "）"),
      "5. **正文和 sourceEvidence 实际归属：**"
    );
    if (!execution.result.ok) {
      lines.push("   - 网页读取失败（" + (execution.result.error ?? "未提供错误码") +
        "）；本次没有可确认的成功正文或 sourceEvidence。");
    } else {
      lines.push("   - 正文：" + (hasBody
        ? (finalUrl ?? "最终响应地址未知") + (bodyTruncated ? "；正文存在截断标记，不能视为完整。" : "；工具未标记正文截断。")
        : "未取得可确认的非空正文。"));
      lines.push("   - sourceEvidence.url：" +
        (evidenceUrls.length > 0 ? evidenceUrls.join("；") : "工具结果未提供有效 sourceEvidence URL。"));
      if (finalUrl && evidenceUrls.length > 0) {
        lines.push("   - 正文最终响应地址与 sourceEvidence URL：" +
          (evidenceUrls.includes(finalUrl) ? "一致。" : "不一致；需要进一步审计来源映射。"));
      }
    }
    return lines.join("\n");
  });

  return sections.join("\n\n");
}
