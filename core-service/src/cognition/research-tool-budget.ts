export interface ToolResultBudgetAppend {
  readonly content: string;
  readonly truncated: boolean;
  readonly originalCharacters: number;
}

export class ResearchToolResultBudget {
  private usedCharacters = 0;
  private successfulCharacters = 0;
  private placeholderCharacters = 0;

  constructor(
    private readonly limit = 80_000,
    private readonly maximumCalls = 4,
    private readonly placeholderReservePerCall = 256
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 ||
        !Number.isSafeInteger(maximumCalls) || maximumCalls < 1 ||
        !Number.isSafeInteger(placeholderReservePerCall) || placeholderReservePerCall < 48) {
      throw new Error("RESEARCH_TOOL_BUDGET_CONFIGURATION_INVALID");
    }
  }

  append(toolId: string, serializedResult: string): ToolResultBudgetAppend {
    const reserve = this.maximumCalls * this.placeholderReservePerCall;
    const successLimit = Math.max(0, this.limit - reserve);
    if (this.successfulCharacters + serializedResult.length <= successLimit) {
      this.successfulCharacters += serializedResult.length;
      this.usedCharacters += serializedResult.length;
      return { content: serializedResult, truncated: false, originalCharacters: serializedResult.length };
    }

    const minimal = JSON.stringify({
      toolId,
      ok: false,
      trust: "untrusted_public_data",
      error: "TOOL_OUTPUT_TOO_LARGE"
    });
    let pageMetadata: Record<string, unknown> | undefined;
    if (toolId === "read_public_page") {
      try {
        const parsed = JSON.parse(serializedResult) as unknown;
        if (typeof parsed === "object" && parsed !== null && "data" in parsed &&
            typeof (parsed as { data?: unknown }).data === "object" &&
            (parsed as { data?: unknown }).data !== null) {
          const data = (parsed as { data: Record<string, unknown> }).data;
          pageMetadata = {
            sourceType: ["html", "markdown", "text"].includes(String(data.sourceType)) ? data.sourceType : "unknown",
            contentCharacters: Number.isSafeInteger(data.contentCharacters) && Number(data.contentCharacters) >= 0 ? data.contentCharacters : 0,
            ...(Number.isSafeInteger(data.contentUtf8Bytes) && Number(data.contentUtf8Bytes) >= 0 ? { contentUtf8Bytes: data.contentUtf8Bytes } : {}),
            ...(typeof data.contentSha256 === "string" && /^[a-f0-9]{64}$/i.test(data.contentSha256) ? { contentSha256: data.contentSha256 } : {}),
            text: "",
            textCharacters: 0,
            textUtf8Bytes: 0
          };
        }
      } catch { /* Never allow malformed tool output to affect budget accounting. */ }
    }
    const detailed = JSON.stringify({
      toolId,
      ok: false,
      trust: "untrusted_public_data",
      error: "TOOL_OUTPUT_TOO_LARGE",
      ...(pageMetadata ? { data: pageMetadata } : {}),
      originalCharacters: serializedResult.length
    });
    const content = detailed.length <= this.placeholderReservePerCall ? detailed : minimal;
    this.placeholderCharacters += content.length;
    this.usedCharacters += content.length;
    if (this.placeholderCharacters > reserve || this.usedCharacters > this.limit) {
      throw new Error("RESEARCH_TOOL_BUDGET_RESERVE_EXHAUSTED");
    }
    return { content, truncated: true, originalCharacters: serializedResult.length };
  }

  get totalCharacters(): number {
    return this.usedCharacters;
  }
}
