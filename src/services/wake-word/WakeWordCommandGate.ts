/**
 * Wake-word initiated conversation session.
 *
 * A local wake event opens a session. Valid local speech refreshes its idle
 * deadline; background noise never does. Successful ASR turns do not close
 * the session, allowing natural multi-turn conversation without re-waking.
 */
export class WakeWordCommandGate {
  private sessionStartedAt = 0;
  private lastActivityAt = 0;
  private lastWakeAt = 0;
  private readonly idleTimeoutMs: number;

  constructor(idleTimeoutMs = 30000) {
    this.idleTimeoutMs = idleTimeoutMs;
    if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) {
      throw new RangeError("连续对话空闲超时时间必须大于 0");
    }
  }

  markWake(now = Date.now()): void {
    this.sessionStartedAt = now;
    this.lastWakeAt = now;
    this.lastActivityAt = now;
  }

  get hasSession(): boolean {
    return this.sessionStartedAt > 0;
  }

  isActiveAt(now = Date.now()): boolean {
    return this.hasSession && now - this.lastActivityAt < this.idleTimeoutMs;
  }

  /** Only locally validated speech may refresh an existing session's idle deadline.
   * The app protects an in-progress local speech segment from timeout until this
   * callback arrives, so completion may legitimately land just after the old deadline.
   */
  markValidSpeech(now = Date.now()): void {
    if (this.hasSession) this.lastActivityAt = now;
  }

  /** Assistant activity extends an existing session but never creates one. */
  markAssistantActivity(now = Date.now()): void {
    if (this.hasSession) this.lastActivityAt = now;
  }

  wasWakeDetectedDuringUtterance(startedAt: number, endedAt = Date.now()): boolean {
    if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || this.lastWakeAt <= 0) return false;
    return startedAt <= this.lastWakeAt && this.lastWakeAt <= endedAt;
  }

  /**
   * Remove a leading wake phrase from ASR text without ending the session.
   * A wake-only transcript returns null, leaving the session ready for a command.
   */
  resolveTranscript(transcript: string, now = Date.now()): string | null {
    if (!this.isActiveAt(now)) return null;

    const command = transcript
      .trim()
      .replace(/^桂芬儿[，,。.!！?？、\s]*/u, "")
      .trim();

    return command || null;
  }

  reset(): void {
    this.sessionStartedAt = 0;
    this.lastActivityAt = 0;
    this.lastWakeAt = 0;
  }
}
