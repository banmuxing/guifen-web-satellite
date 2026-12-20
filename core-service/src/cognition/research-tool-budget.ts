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
    private readonly placeholderReservePerCall = 128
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
    const detailed = JSON.stringify({
      toolId,
      ok: false,
      trust: "untrusted_public_data",
      error: "TOOL_OUTPUT_TOO_LARGE",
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
