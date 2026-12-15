/** 语音合成服务统一契约。播放设备和播报队列不属于 Provider。 */
export interface TTSProvider {
  readonly id: string;
  readonly name: string;
  synthesize(text: string, signal?: AbortSignal): Promise<ArrayBuffer>;
}
