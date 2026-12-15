import type { ASRProvider, ASRRequest, ASRResult } from "./ASRProvider";

/**
 * ASR 服务管理器。
 * 负责 Provider 注册、默认服务选择和统一调用，不关心音频来自哪个终端。
 */
export class ASRManager {
  private readonly providers = new Map<string, ASRProvider>();
  private defaultProviderId: string;

  constructor(providers: ASRProvider[], defaultProviderId: string) {
    for (const provider of providers) {
      this.register(provider);
    }

    if (!this.providers.has(defaultProviderId)) {
      throw new Error(`默认 ASR 服务不存在：${defaultProviderId}`);
    }

    this.defaultProviderId = defaultProviderId;
  }

  register(provider: ASRProvider): void {
    if (!provider.id.trim()) {
      throw new Error("ASR Provider 必须提供非空 ID");
    }

    if (this.providers.has(provider.id)) {
      throw new Error(`ASR Provider ID 重复：${provider.id}`);
    }

    this.providers.set(provider.id, provider);
  }

  setDefaultProvider(providerId: string): void {
    if (!this.providers.has(providerId)) {
      throw new Error(`未注册的 ASR 服务：${providerId}`);
    }

    this.defaultProviderId = providerId;
  }

  getDefaultProvider(): Pick<ASRProvider, "id" | "name"> {
    const provider = this.providers.get(this.defaultProviderId);

    if (!provider) {
      throw new Error("默认 ASR 服务不可用");
    }

    return { id: provider.id, name: provider.name };
  }

  listProviders(): Array<Pick<ASRProvider, "id" | "name">> {
    return Array.from(this.providers.values(), ({ id, name }) => ({ id, name }));
  }

  async transcribe(
    request: ASRRequest,
    providerId: string = this.defaultProviderId,
  ): Promise<ASRResult> {
    const provider = this.providers.get(providerId);

    if (!provider) {
      throw new Error(`未注册的 ASR 服务：${providerId}`);
    }

    if (!request.audio.bytes.byteLength) {
      throw new Error("录音文件为空，无法识别");
    }

    const result = await provider.transcribe(request);
    const text = result.text.trim();

    return {
      ...result,
      text,
      provider: provider.id,
    };
  }
}
