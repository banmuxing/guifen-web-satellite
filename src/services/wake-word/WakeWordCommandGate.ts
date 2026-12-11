/**
 * Wake-word command gate.
 *
 * A local wake-word hit opens a short command window. The utterance containing
 * the wake word is eligible too, so "桂芬儿，帮我……" can be spoken naturally
 * without requiring an artificial pause.
 */
export class WakeWordCommandGate {
  private armedUntil = 0;
  private readonly windowMs: number;

  constructor(windowMs = 10000) {
    this.windowMs = windowMs;
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new RangeError("唤醒后的指令等待时间必须大于 0");
    }
  }

  markWake(now = Date.now()): void {
    this.armedUntil = now + this.windowMs;
  }

  get isArmed(): boolean {
    return this.isArmedAt(Date.now());
  }

  isArmedAt(now: number): boolean {
    return now < this.armedUntil;
  }

  /**
   * Remove a leading wake phrase from ASR output.
   * Empty output means the user only said the wake word; keep the gate open
   * for a follow-up command instead of sending the wake phrase to the LLM.
   */
  resolveTranscript(transcript: string, now = Date.now()): string | null {
    if (!this.isArmedAt(now)) return null;

    const command = transcript
      .trim()
      .replace(/^桂芬儿[，,。.!！?？、s]*/u, "")
      .trim();

    if (!command) {
      this.markWake(now);
      return null;
    }

    this.reset();
    return command;
  }

  reset(): void {
    this.armedUntil = 0;
  }
}
