/**
 * 桂芬儿终端的本地能力契约。
 * 这里只描述终端自身能做什么，不包含 Nestor 或其他中枢的通信协议。
 */
import type { AudioInputCapability } from "./AudioInputCapability.ts";

export interface TerminalSpeechCallbacks {
  onStatus(message: string): void;
  /** 整个语音输出任务（包括网络合成等待和实际播放）是否繁忙。 */
  onSpeaking(speaking: boolean): void;
  /** 音频是否正在扬声器实际播放；用于协调麦克风回声保护。 */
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
  /** True while synthesis, playback, or queued speech is being processed. */
  readonly isSpeaking: boolean;
  /** True only while synthesized audio is actively playing through the output. */
  readonly isPlaybackActive: boolean;
}

export interface TerminalListeningCallbacks {
  onStatus(message: string): void;
  onRecording(recording: boolean): void;
  onPlayback(playing: boolean): void;
  onAudioCaptured(audio: Blob, durationMs: number): void;
  onError(error: unknown): void;
}

export interface ListeningCapability {
  startRecording(): Promise<void>;
  stopRecording(): Promise<Blob | null>;
  playRecording(audio: Blob): Promise<void>;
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
