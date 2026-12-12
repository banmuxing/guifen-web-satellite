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
  private readonly state: BrowserPlaybackInterruptionState;
  private readonly interruptPlayback: () => void;

  constructor(state: BrowserPlaybackInterruptionState, interruptPlayback: () => void) {
    this.state = state;
    this.interruptPlayback = interruptPlayback;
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

  handleSpeechStart(): void {
    if (this.interrupting) return;
    this.interrupting = true;
    this.state.continuousListeningStatus = "检测到播报期间的人声，正在停止桂芬儿播报并保留插话音频";
    this.interruptPlayback();
  }

  handleCapturedSegment(audio: AudioPayload, durationMs: number): void {
    this.state.lastRecordingAudio = audio;
    this.state.lastRecordingDurationMs = durationMs;
    this.state.lastRecordingBytes = audio.bytes.byteLength;
    this.state.lastRecordingMimeType = audio.mimeType || "audio/wav";
    this.state.lastRecordingSource = "playback-interruption";
    this.state.microphoneStatus = "播报期间的插话音频已保留在本地；未通过唤醒授权不会上传 ASR";
  }

  handleCaptureFinished(captured: boolean): void {
    this.interrupting = false;
    this.state.continuousListeningStatus = captured
      ? "已停止播报并保留你的插话音频；当前仍按唤醒授权规则决定是否进入 ASR"
      : "播报已停止，但本段未形成有效音频；已恢复自主监听";
  }

  reset(): void {
    this.interrupting = false;
  }
}
