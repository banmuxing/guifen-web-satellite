/**
 * 桂芬儿终端的本地能力契约。
 * 这里只描述终端自身能做什么，不包含 Nestor 或其他中枢的通信协议。
 */
import type { AudioInputCapability } from "./AudioInputCapability.ts";
import type { AudioPayload } from "./AudioPayload.ts";
import type { ObservableCapability } from "./CapabilityState.ts";

export interface SpeechOutputState {
  readonly enabled: boolean;
  readonly speaking: boolean;
  readonly playbackActive: boolean;
}

export interface TerminalSpeechCallbacks {
  onStatus(message: string): void;
  /** UI 通知：语音输出任务状态发生变化；业务判断读取 SpeechOutputCapability.isSpeaking。 */
  onSpeaking(speaking: boolean): void;
  /** UI/诊断通知：扬声器播放状态发生变化；业务判断读取 SpeechOutputCapability.isPlaybackActive。 */
  onPlayback?(playing: boolean): void;
  onEnabled(enabled: boolean): void;
}

export interface SpeechOutputCapability {
  enable(): Promise<void>;
  disable(): void;
  toggle(): void;
  speak(text: string): void;
  /** Stop current synthesis/playback and discard queued speech immediately. */
  interrupt(): void;
  /** Temporarily lower the active audio source without stopping playback. */
  duckPlayback?(targetGain?: number, rampMs?: number): boolean;
  /** Restore the active audio source to normal volume. */
  restorePlayback?(rampMs?: number): boolean;
  /** True while synthesis, playback, or queued speech is being processed. */
  readonly isSpeaking: boolean;
  /** True only while synthesized audio is actively playing through the output. */
  readonly isPlaybackActive: boolean;
}

export interface ObservableSpeechOutputCapability extends SpeechOutputCapability, ObservableCapability<SpeechOutputState> {}

export interface TerminalListeningCallbacks {
  onStatus(message: string): void;
  onRecording(recording: boolean): void;
  onPlayback(playing: boolean): void;
  onAudioCaptured(audio: AudioPayload, durationMs: number): void;
  onError(error: unknown): void;
}

export interface ListeningCapability {
  startRecording(): Promise<void>;
  stopRecording(): Promise<AudioPayload | null>;
  playRecording(audio: AudioPayload): Promise<void>;
  stopPlayback(): void;
  readonly isRecording: boolean;
  readonly isPlaying: boolean;
}

export interface TerminalCapabilities {
  readonly speech: SpeechOutputCapability;
  readonly listening: ListeningCapability;
  readonly audioInput: AudioInputCapability;
  dispose(): Promise<void>;
}
