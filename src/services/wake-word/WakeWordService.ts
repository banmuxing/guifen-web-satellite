import { createKeywordSpotter, type Detection, type KeywordSpotter } from "@sherpaw/kws";

export type WakeWordState = "disabled" | "loading" | "ready" | "error";

export interface WakeWordCallbacks {
  onStateChange?(state: WakeWordState): void;
  onWake?(detection: Detection): void;
  onError?(error: unknown): void;
}

export interface WakeWordOptions {
  modelBaseUrl?: string;
  fetcher?: typeof fetch;
  threshold?: number;
  cooldownMs?: number;
}

const MODEL_BASE_URL =
  "https://huggingface.co/moeru-ai/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/resolve/1770a4b22db32184c110ac43c601db17cc9c93f8/install/bin/wasm";

export const GUIFEN_KEYWORD = {
  label: "桂芬儿",
  // sherpa-onnx text2token / ppinyin encoding for guì fēn ér.
  // Every token is present in this model's tokens.txt.
  tokens: ["g", "uì", "f", "ēn", "ér"],
} as const;

/** Stateful linear resampler. Keeps boundary samples so adjacent audio frames remain continuous. */
export class StreamingPcmResampler {
  private buffer = new Float32Array(0);
  private position = 0;
  private inputRate: number | null = null;

  process(samples: Float32Array, inputRate: number, outputRate = 16000): Float32Array {
    if (samples.length === 0) return new Float32Array(0);
    if (!Number.isFinite(inputRate) || inputRate < outputRate) {
      throw new RangeError("输入采样率必须不低于目标采样率");
    }
    if (this.inputRate !== null && this.inputRate !== inputRate) {
      this.reset();
    }
    this.inputRate = inputRate;

    const joined = new Float32Array(this.buffer.length + samples.length);
    joined.set(this.buffer);
    joined.set(samples, this.buffer.length);

    if (inputRate === outputRate) {
      this.buffer = new Float32Array(0);
      this.position = 0;
      return new Float32Array(samples);
    }

    const step = inputRate / outputRate;
    const output: number[] = [];
    while (this.position + 1 < joined.length) {
      const index = Math.floor(this.position);
      const fraction = this.position - index;
      output.push(joined[index] * (1 - fraction) + joined[index + 1] * fraction);
      this.position += step;
    }

    const consumed = Math.min(Math.floor(this.position), joined.length - 1);
    this.buffer = joined.slice(consumed);
    this.position -= consumed;
    return Float32Array.from(output);
  }

  reset(): void {
    this.buffer = new Float32Array(0);
    this.position = 0;
    this.inputRate = null;
  }
}

/**
 * Browser-local wake-word detector. Audio is processed in a dedicated Sherpaw Worker;
 * this service never uploads microphone samples or contacts Nestor.
 */
export class WakeWordService {
  private spotter: KeywordSpotter | null = null;
  private loading: Promise<void> | null = null;
  private enabled = false;
  private state: WakeWordState = "disabled";
  private lastWakeAt = 0;
  private audioQueue: Promise<void> = Promise.resolve();
  private readonly resampler = new StreamingPcmResampler();
  private readonly callbacks: WakeWordCallbacks;
  private readonly fetcher: typeof fetch;
  private readonly modelBaseUrl: string;
  private readonly cooldownMs: number;
  private readonly threshold: number;

  constructor(
    callbacks: WakeWordCallbacks = {},
    options: WakeWordOptions = {},
  ) {
    this.callbacks = callbacks;
    // Keep the browser Window context: native window.fetch throws Illegal invocation when detached.
    this.fetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.modelBaseUrl = options.modelBaseUrl ?? MODEL_BASE_URL;
    this.cooldownMs = options.cooldownMs ?? 1800;
    this.threshold = options.threshold ?? 0.35;
  }

  get currentState(): WakeWordState {
    return this.state;
  }

  async start(): Promise<void> {
    if (this.enabled && this.spotter) return;
    this.enabled = true;
    try {
      await this.ensureLoaded();
      if (!this.enabled) return;
      await this.spotter?.reset();
      this.resampler.reset();
      this.setState("ready");
    } catch (error) {
      this.enabled = false;
      this.setState("error");
      this.callbacks.onError?.(error);
      throw error;
    }
  }

  async flush(): Promise<void> {
    await this.audioQueue;
  }

  stop(): void {
    this.enabled = false;
    this.resampler.reset();
    this.setState("disabled");
    void this.audioQueue.then(() => this.spotter?.reset()).catch((error) => {
      this.callbacks.onError?.(error);
    });
  }

  /** Feed mono Float32 PCM from the shared browser microphone stream. */
  feedAudio(samples: Float32Array, sampleRate: number): void {
    if (!this.enabled || !this.spotter || samples.length === 0) return;

    let pcm: Float32Array;
    try {
      pcm = this.resampler.process(samples, sampleRate, 16000);
    } catch (error) {
      this.callbacks.onError?.(error);
      return;
    }
    if (pcm.length === 0) return;

    const snapshot = new Float32Array(pcm);
    this.audioQueue = this.audioQueue.then(async () => {
      if (!this.enabled || !this.spotter) return;
      const detections = await this.spotter.processAudio(snapshot, 16000);
      const now = Date.now();
      for (const detection of detections) {
        if (detection.label !== GUIFEN_KEYWORD.label || now - this.lastWakeAt < this.cooldownMs) continue;
        this.lastWakeAt = now;
        this.callbacks.onWake?.(detection);
      }
    }).catch((error) => {
      this.callbacks.onError?.(error);
    });
  }

  async dispose(): Promise<void> {
    this.enabled = false;
    await this.loading?.catch(() => {});
    await this.audioQueue.catch(() => {});
    this.spotter?.dispose();
    this.spotter = null;
    this.resampler.reset();
    this.setState("disabled");
  }

  private async ensureLoaded(): Promise<void> {
    if (this.spotter) return;
    if (this.loading) return this.loading;

    this.setState("loading");
    this.loading = (async () => {
      const dataUrl = `${this.modelBaseUrl}/preload.data`;
      const metadataUrl = `${this.modelBaseUrl}/preload.js.metadata`;
      const [dataResponse, metadataResponse] = await Promise.all([
        this.fetcher(dataUrl),
        this.fetcher(metadataUrl),
      ]);
      if (!dataResponse.ok || !metadataResponse.ok) {
        throw new Error("桂芬儿唤醒词模型下载失败，请检查网络或模型资源地址");
      }

      const [data, metadata] = await Promise.all([
        dataResponse.arrayBuffer(),
        metadataResponse.json(),
      ]);

      this.spotter = await createKeywordSpotter({
        model: {
          data,
          metadata: metadata as never,
        },
        keywords: [{
          label: GUIFEN_KEYWORD.label,
          matches: [{ tokens: [...GUIFEN_KEYWORD.tokens], threshold: this.threshold }],
        }],
        maxPendingAudio: 2,
      });
    })().finally(() => {
      this.loading = null;
    });

    return this.loading;
  }

  private setState(state: WakeWordState): void {
    if (this.state === state) return;
    this.state = state;
    this.callbacks.onStateChange?.(state);
  }
}
