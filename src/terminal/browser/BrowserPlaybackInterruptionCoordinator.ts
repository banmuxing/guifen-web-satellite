import type { PlaybackSpeechPresenceObservation } from "../../services/vad/PlaybackSpeechPresence";
import type { AudioPayload } from "../../core/AudioPayload.ts";

export interface BrowserPlaybackInterruptionState {
  continuousListeningStatus: string;
  playbackSpeechCandidateCount: number;
  playbackSpeechConfirmedCount: number;
  playbackSpeechPresenceStatus: string;
  lastRecordingAudio: AudioPayload | null;
  lastRecordingDurationMs: number;
  lastRecordingBytes: number;
  lastRecordingMimeType: string;
  lastRecordingSource: "manual" | "playback-interruption" | null;
  microphoneStatus: string;
}

/**
 * Owns the browser satellite's playback-interruption handoff state.
 * It does not decide ASR authorization; captured audio still passes through
 * WakeWordSessionCoordinator before any backend submission.
 */
export class BrowserPlaybackInterruptionCoordinator {
  private interrupting = false;
  private activeCandidateId: string | null = null;
  private readonly state: BrowserPlaybackInterruptionState;
  private readonly interruptPlayback: () => void;
  private readonly duckPlayback: () => boolean;
  private readonly restorePlayback: () => boolean;

  constructor(
    state: BrowserPlaybackInterruptionState,
    interruptPlayback: () => void,
    duckPlayback: () => boolean = () => false,
    restorePlayback: () => boolean = () => false,
  ) {
    this.state = state;
    this.interruptPlayback = interruptPlayback;
    this.duckPlayback = duckPlayback;
    this.restorePlayback = restorePlayback;
  }

  get isInterrupting(): boolean {
    return this.interrupting;
  }

  observePresence(observation: PlaybackSpeechPresenceObservation): void {
    if (observation.candidateAccepted) this.state.playbackSpeechCandidateCount += 1;
    if (observation.speechDetected) this.state.playbackSpeechConfirmedCount += 1;
    this.state.playbackSpeechPresenceStatus = observation.speechDetected
      ? `Sherpa 检测到语音活动（${(observation.durationMs / 1000).toFixed(1)} 秒）；可能来自用户，也可能是扬声器回灌`
      : `检测到候选声音（${(observation.durationMs / 1000).toFixed(1)} 秒），未通过 Sherpa 人声确认`;
  }

  handleSpeechStart(candidateId = "default"): void {
    if (this.interrupting) return;
    this.interrupting = true;
    this.activeCandidateId = candidateId;
    const ducked = this.duckPlayback();
    this.state.continuousListeningStatus = ducked
      ? "检测到播报期间的候选声音，已暂时降低音量，正在确认是否为有效插话"
      : "检测到播报期间的候选声音，正在确认是否为有效插话";
  }

  /** Apply the pending candidate's ducking to a newer source in the same decision window. */
  duckCurrentPlayback(): boolean {
    return this.interrupting && this.duckPlayback();
  }

  handleCapturedSegment(audio: AudioPayload, durationMs: number): void {
    this.state.lastRecordingAudio = audio;
    this.state.lastRecordingDurationMs = durationMs;
    this.state.lastRecordingBytes = audio.bytes.byteLength;
    this.state.lastRecordingMimeType = audio.mimeType || "audio/wav";
    this.state.lastRecordingSource = "playback-interruption";
    this.state.microphoneStatus = "播报期间的插话音频已保留在本地；未通过唤醒授权不会上传 ASR";
  }

  handleCaptureFinished(captured: boolean, candidateId?: string): boolean {
    if (candidateId !== undefined && this.activeCandidateId !== candidateId) return false;
    this.state.continuousListeningStatus = captured
      ? "插话音频已保留，正在通过唤醒授权和 ASR 确认内容；原播报暂时保留"
      : "候选声音未形成有效插话，正在恢复原播报";
    if (!captured) this.resolveCandidate(false, candidateId);
    return true;
  }

  /** Abandon an obsolete candidate without touching playback; KWS owns the immediate interrupt. */
  abandonCandidate(candidateId: string): boolean {
    if (!this.interrupting || this.activeCandidateId !== candidateId) return false;
    this.interrupting = false;
    this.activeCandidateId = null;
    return true;
  }

  /** Resolve exactly one candidate after the existing authorization and ASR pipeline. */
  resolveCandidate(interrupt: boolean, candidateId?: string): boolean {
    if (!this.interrupting) return false;
    if (candidateId !== undefined && this.activeCandidateId !== candidateId) return false;
    this.interrupting = false;
    this.activeCandidateId = null;
    if (interrupt) {
      this.state.continuousListeningStatus = "已确认有效插话，停止当前播报并交付指令";
      this.interruptPlayback();
    } else {
      this.restorePlayback();
      this.state.continuousListeningStatus = "确认是短促语气词或无效声音，已恢复原播报";
    }
    return true;
  }

  reset(): void {
    if (this.interrupting) this.restorePlayback();
    this.interrupting = false;
    this.activeCandidateId = null;
  }
}
