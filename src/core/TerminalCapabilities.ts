import type { SpeechOutputCallbacks } from "../services/tts/SpeechOutput";

/**
 * 桂芬儿终端的本地能力契约。
 *
 * 这里描述的是终端自身能做什么，不包含 Nestor 或其他中枢的通信协议。
 * 后续接入麦克风、摄像头和传感器时，再分别扩展对应能力接口。
 */
export interface SpeechOutputCapability {
  enable(): Promise<void>;
  disable(): void;
  toggle(): void;
  speak(text: string): void;
}

export interface TerminalCapabilities {
  /** 终端的语音输出能力。 */
  readonly speech: SpeechOutputCapability;

  /** 释放终端能力占用的浏览器资源。 */
  dispose(): Promise<void>;
}

/** 浏览器终端创建语音能力时使用的回调。 */
export type TerminalSpeechCallbacks = SpeechOutputCallbacks;
