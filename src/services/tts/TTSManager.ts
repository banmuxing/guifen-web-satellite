import type { TTSProvider } from "./TTSProvider";

/** TTS 服务管理器：统一管理服务注册、默认服务和合成调用。 */
export class TTSManager implements TTSProvider {
  readonly id = "tts-manager";
  readonly name = "桂芬儿语音合成管理器";

  private readonly providers = new Map<string, TTSProvider>();
  private defaultProviderId: string;

  constructor(providers: TTSProvider[], defaultProviderId: string) {
    for (const provider of providers) this.register(provider);
    if (!this.providers.has(defaultProviderId)) {
      throw new Error(`默认 TTS 服务不存在：${defaultProviderId}`);
    }
    this.defaultProviderId = defaultProviderId;
  }

  register(provider: TTSProvider): void {
    if (!provider.id.trim()) throw new Error("TTS Provider 必须提供非空 ID");
    if (this.providers.has(provider.id)) {
      throw new Error(`TTS Provider ID 重复：${provider.id}`);
    }
    this.providers.set(provider.id, provider);
  }

  setDefaultProvider(providerId: string): void {
    if (!this.providers.has(providerId)) {
      throw new Error(`未注册的 TTS 服务：${providerId}`);
    }
    this.defaultProviderId = providerId;
  }

  getDefaultProvider(): Pick<TTSProvider, "id" | "name"> {
    const provider = this.providers.get(this.defaultProviderId);
    if (!provider) throw new Error("默认 TTS 服务不可用");
    return { id: provider.id, name: provider.name };
  }

  listProviders(): Array<Pick<TTSProvider, "id" | "name">> {
    return Array.from(this.providers.values(), ({ id, name }) => ({ id, name }));
  }

  synthesize(text: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    const provider = this.providers.get(this.defaultProviderId);
    if (!provider) throw new Error("默认 TTS 服务不可用");
    return provider.synthesize(text, signal);
  }
}
