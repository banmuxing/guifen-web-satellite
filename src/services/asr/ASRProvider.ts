/** ASR 请求与结果契约。终端和交互层只依赖此接口，不依赖具体识别服务。 */
import type { AudioPayload } from "../../core/AudioPayload.ts";
export interface ASRRequest {
  audio: AudioPayload;
  language?: string;
  signal?: AbortSignal;
}

export interface ASRResult {
  text: string;
  language?: string;
  duration?: number;
  /** 实际完成识别的 Provider ID。 */
  provider: string;
}

export interface ASRProvider {
  readonly id: string;
  readonly name: string;
  transcribe(request: ASRRequest): Promise<ASRResult>;
}
