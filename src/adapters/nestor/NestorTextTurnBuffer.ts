/** Collects ordered Nestor text fragments and emits one complete assistant turn. */
export class NestorTextTurnBuffer {
  private readonly parts: string[] = [];
  private readonly onComplete: (text: string) => void;

  constructor(onComplete: (text: string) => void) {
    this.onComplete = onComplete;
  }

  push(text: string, final: boolean): void {
    if (text.length > 0) this.parts.push(text);
    if (!final) return;

    const complete = this.parts.join("");
    this.parts.length = 0;
    if (complete.length > 0) this.onComplete(complete);
  }

  reset(): void {
    this.parts.length = 0;
  }
}
