/**
 * Wake-word command gate.
 *
 * The command window is measured from the wake event. An utterance is accepted
 * when it starts inside that window, or when the wake word was detected during
 * that same utterance. This avoids discarding a long command merely because
 * the user finished speaking more than 10 seconds after saying the wake word.
 */
export class WakeWordCommandGate {
  private armedAt = 0;
  private armedUntil = 0;
  private readonly windowMs: number;

  constructor(windowMs = 10000) {
    this.windowMs = windowMs;
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new RangeError("唤醒后的指令等待时间必须大于 0");
    }
  }

  markWake(now = Date.now()): void {
    this.armedAt = now;
    this.armedUntil = now + this.windowMs;
  }

  get isArmed(): boolean {
    return this.isArmedAt(Date.now());
  }

  isArmedAt(now: number): boolean {
    return now < this.armedUntil;
  }

  isArmedForUtterance(startedAt: number, endedAt = Date.now()): boolean {
    if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return false;
    const startedInsideWindow = startedAt >= this.armedAt && startedAt < this.armedUntil;
    const wakeDetectedDuringUtterance = startedAt <= this.armedAt && this.armedAt <= endedAt;
    return this.armedUntil > 0 && (startedInsideWindow || wakeDetectedDuringUtterance);
  }

  wasWakeDetectedDuringUtterance(startedAt: number, endedAt = Date.now()): boolean {
    if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || this.armedAt <= 0) return false;
    return startedAt <= this.armedAt && this.armedAt <= endedAt;
  }

  /**
   * Remove a leading wake phrase from ASR output.
   * Empty output means the user only said the wake word; keep the gate open
   * for a follow-up command instead of sending the wake phrase to the LLM.
   */
  resolveTranscript(
    transcript: string,
    now = Date.now(),
    utteranceStartedAt = now,
  ): string | null {
    if (!this.isArmedForUtterance(utteranceStartedAt, now)) return null;

    const command = transcript
      .trim()
      .replace(/^桂芬儿[，,。.!！?？、\s]*/u, "")
      .trim();

    if (!command) {
      this.markWake(now);
      return null;
    }

    this.reset();
    return command;
  }

  reset(): void {
    this.armedAt = 0;
    this.armedUntil = 0;
  }
}
