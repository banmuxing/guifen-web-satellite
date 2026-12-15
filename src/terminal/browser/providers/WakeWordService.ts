import { createKeywordSpotter, type Detection, type KeywordSpotter } from "@sherpaw/kws";
import type { ObservableWakeWordProvider } from "../../../core/AudioDetectionProviders.ts";
import type { CapabilityEvent, CapabilityFault, CapabilitySnapshot } from "../../../core/CapabilityState.ts";
import { StreamingPcmResampler } from "../../../services/audio/StreamingPcmResampler.ts";
export { StreamingPcmResampler } from "../../../services/audio/StreamingPcmResampler.ts";

export type WakeWordState = "disabled" | "loading" | "ready" | "error";

export type WakeWordSnapshot = CapabilitySnapshot<WakeWordState>;

export interface WakeWordCallbacks {
  onStateChange?(state: WakeWordState): void;
  onWake?(detection: Detection, wakeEndSample: number): void;
  onError?(error: unknown): void;
}

export interface CachedWakeWordModel {
  data: ArrayBuffer;
  metadata: unknown;
}

export interface WakeWordModelCache {
  get(key: string): Promise<CachedWakeWordModel | null>;
  set(key: string, model: CachedWakeWordModel): Promise<void>;
}

export interface WakeWordOptions {
  modelBaseUrl?: string;
  fetcher?: typeof fetch;
  modelCache?: WakeWordModelCache;
  threshold?: number;
  cooldownMs?: number;
  /** Test seam for deterministic queue and lifecycle race coverage. */
  createSpotter?: typeof createKeywordSpotter;
}

const MODEL_CACHE_DB = "guifen-wake-word-models";
const MODEL_CACHE_STORE = "models";

function openModelCacheDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(MODEL_CACHE_DB, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(MODEL_CACHE_STORE)) {
        database.createObjectStore(MODEL_CACHE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开本地模型缓存"));
    request.onblocked = () => reject(new Error("本地模型缓存正在被其他页面占用"));
  });
}

/** Persistent browser cache; gracefully degrades to network loading when IndexedDB is unavailable. */
export const indexedDbWakeWordModelCache: WakeWordModelCache = {
  async get(key) {
    const database = await openModelCacheDatabase();
    if (!database) return null;

    return new Promise((resolve, reject) => {
      const transaction = database.transaction(MODEL_CACHE_STORE, "readonly");
      const request = transaction.objectStore(MODEL_CACHE_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result as CachedWakeWordModel | undefined;
        resolve(value?.data instanceof ArrayBuffer && value.metadata !== undefined ? value : null);
      };
      request.onerror = () => reject(request.error ?? new Error("读取本地模型缓存失败"));
      transaction.oncomplete = () => database.close();
      transaction.onerror = () => database.close();
      transaction.onabort = () => database.close();
    });
  },

  async set(key, model) {
    const database = await openModelCacheDatabase();
    if (!database) return;

    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(MODEL_CACHE_STORE, "readwrite");
      transaction.objectStore(MODEL_CACHE_STORE).put(model, key);
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => {
        database.close();
        reject(transaction.error ?? new Error("写入本地模型缓存失败"));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error ?? new Error("写入本地模型缓存被中断"));
      };
    });
  },
};

const MODEL_BASE_URL =
  "https://huggingface.co/moeru-ai/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/resolve/1770a4b22db32184c110ac43c601db17cc9c93f8/install/bin/wasm";

export const GUIFEN_KEYWORD = {
  label: "桂芬儿",
  // sherpa-onnx text2token / ppinyin encoding for guì fēn ér.
  // Every token is present in this model's tokens.txt.
  tokens: ["g", "uì", "f", "ēn", "ér"],
} as const;

/**
 * Browser-local wake-word detector. Audio is processed in a dedicated Sherpaw Worker;
 * this service never uploads microphone samples or contacts Nestor.
 */
export class WakeWordService implements ObservableWakeWordProvider {
  private spotter: KeywordSpotter | null = null;
  private loading: Promise<void> | null = null;
  private enabled = false;
  private state: WakeWordState = "disabled";
  private fault: CapabilityFault | null = null;
  private readonly eventListeners = new Set<(event: CapabilityEvent<WakeWordState>) => void>();
  private disposed = false;
  private lastWakeAt = 0;
  private totalSamplesFed = 0;
  private streamBaseSample = 0;
  private lastWakeEndSample = 0;
  private audioQueue: Promise<void> = Promise.resolve();
  private readonly resampler = new StreamingPcmResampler();
  private readonly callbacks: WakeWordCallbacks;
  private readonly fetcher: typeof fetch;
  private readonly modelCache: WakeWordModelCache;
  private readonly modelBaseUrl: string;
  private readonly cooldownMs: number;
  private readonly threshold: number;
  private readonly createSpotter: typeof createKeywordSpotter;
  private runGeneration = 0;

  constructor(
    callbacks: WakeWordCallbacks = {},
    options: WakeWordOptions = {},
  ) {
    this.callbacks = callbacks;
    // Keep the browser Window context: native window.fetch throws Illegal invocation when detached.
    this.fetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.modelCache = options.modelCache ?? indexedDbWakeWordModelCache;
    this.modelBaseUrl = options.modelBaseUrl ?? MODEL_BASE_URL;
    this.cooldownMs = options.cooldownMs ?? 1800;
    this.threshold = options.threshold ?? 0.35;
    this.createSpotter = options.createSpotter ?? createKeywordSpotter;
  }

  get currentState(): WakeWordState {
    return this.state;
  }

  getSnapshot(): WakeWordSnapshot {
    return { state: this.state, fault: this.fault };
  }

  subscribeEvents(listener: (event: CapabilityEvent<WakeWordState>) => void): () => void {
    if (this.disposed) return () => {};
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Absolute 16 kHz sample position at the end of the most recent wake phrase. */
  get lastDetectionEndSample(): number {
    return this.lastWakeEndSample;
  }

  async start(): Promise<void> {
    if (this.enabled && this.spotter) return;
    const generation = ++this.runGeneration;
    this.enabled = true;
    try {
      await this.ensureLoaded();
      if (!this.enabled || generation !== this.runGeneration) return;
      const resetTask = this.audioQueue.then(async () => {
        if (!this.enabled || generation !== this.runGeneration) return;
        await this.spotter?.reset();
      });
      this.audioQueue = resetTask.catch((error) => {
        this.callbacks.onError?.(error);
      });
      await resetTask;
      if (!this.enabled || generation !== this.runGeneration) return;
      this.resampler.reset();
      this.totalSamplesFed = 0;
      this.streamBaseSample = 0;
      this.lastWakeEndSample = 0;
      this.clearFault();
      this.setState("ready");
    } catch (error) {
      if (generation !== this.runGeneration) return;
      this.enabled = false;
      this.setState("error");
      this.raiseFault("wakeword.start-failed", error);
      this.callbacks.onError?.(error);
      throw error;
    }
  }

  async flush(): Promise<void> {
    await this.audioQueue;
  }

  stop(): void {
    const generation = ++this.runGeneration;
    this.enabled = false;
    this.resampler.reset();
    this.totalSamplesFed = 0;
    this.streamBaseSample = 0;
    this.lastWakeEndSample = 0;
    this.setState("disabled");
    const resetTask = this.audioQueue.then(async () => {
      if (!this.enabled && generation === this.runGeneration) await this.spotter?.reset();
    });
    this.audioQueue = resetTask.catch((error) => {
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
      this.raiseFault("wakeword.audio-processing-failed", error);
      this.callbacks.onError?.(error);
      return;
    }
    if (pcm.length === 0) return;

    const snapshot = new Float32Array(pcm);
    const generation = this.runGeneration;
    this.audioQueue = this.audioQueue.then(async () => {
      if (!this.enabled || !this.spotter || generation !== this.runGeneration) return;
      const streamBaseSample = this.streamBaseSample;
      const detections = await this.spotter.processAudio(snapshot, 16000);
      // stop/restart/dispose may occur while the Worker is processing this frame.
      // A result from an earlier run must never reopen an expired wake session.
      if (!this.enabled || generation !== this.runGeneration) return;
      this.totalSamplesFed += snapshot.length;
      const now = Date.now();
      for (const detection of detections) {
        if (detection.label !== GUIFEN_KEYWORD.label || now - this.lastWakeAt < this.cooldownMs) continue;
        this.lastWakeAt = now;
        // Sherpaw exposes segment start + token-relative timestamps. Convert the
        // final token time to the absolute 16 kHz stream sample timeline.
        const tokenEnd = detection.timestamps.length > 0
          ? detection.timestamps[detection.timestamps.length - 1]
          : 0;
        const relativeEndSeconds = detection.startTime + tokenEnd;
        const wakeEndSample = Number.isFinite(relativeEndSeconds) && relativeEndSeconds > 0
          ? streamBaseSample + Math.round(relativeEndSeconds * 16000)
          : this.totalSamplesFed;
        this.lastWakeEndSample = Math.min(wakeEndSample, this.totalSamplesFed);
        this.callbacks.onWake?.(detection, this.lastWakeEndSample);
      }
      // Sherpaw resets its internal stream after a keyword hit. The next frame
      // therefore starts a new timestamp epoch at the end of this processed chunk.
      if (detections.length > 0) this.streamBaseSample = this.totalSamplesFed;
    }).catch((error) => {
      this.raiseFault("wakeword.worker-failed", error);
      this.callbacks.onError?.(error);
    });
  }

  async dispose(): Promise<void> {
    this.runGeneration += 1;
    this.enabled = false;
    await this.loading?.catch(() => {});
    await this.audioQueue.catch(() => {});
    this.spotter?.dispose();
    this.spotter = null;
    this.resampler.reset();
    this.totalSamplesFed = 0;
    this.streamBaseSample = 0;
    this.lastWakeEndSample = 0;
    this.setState("disabled");
    this.disposed = true;
    this.eventListeners.clear();
  }

  private async ensureLoaded(): Promise<void> {
    if (this.spotter) return;
    if (this.loading) return this.loading;

    this.setState("loading");
    this.loading = (async () => {
      const dataUrl = `${this.modelBaseUrl}/preload.data`;
      const metadataUrl = `${this.modelBaseUrl}/preload.js.metadata`;
      const cacheKey = `sherpaw-kws-v1:${this.modelBaseUrl}`;

      // IndexedDB survives page refreshes, unlike this service's in-memory spotter.
      // If storage is unavailable or quota is exhausted, continue with a normal download.
      let cachedModel: CachedWakeWordModel | null = null;
      try {
        cachedModel = await this.modelCache.get(cacheKey);
      } catch (error) {
        console.warn("读取桂芬儿本地唤醒模型缓存失败，将重新下载：", error);
      }

      let data: ArrayBuffer;
      let metadata: unknown;
      if (cachedModel) {
        data = cachedModel.data;
        metadata = cachedModel.metadata;
      } else {
        const [dataResponse, metadataResponse] = await Promise.all([
          this.fetcher(dataUrl),
          this.fetcher(metadataUrl),
        ]);
        if (!dataResponse.ok || !metadataResponse.ok) {
          throw new Error("桂芬儿唤醒词模型下载失败，请检查网络或模型资源地址");
        }

        [data, metadata] = await Promise.all([
          dataResponse.arrayBuffer(),
          metadataResponse.json(),
        ]);

        try {
          await this.modelCache.set(cacheKey, { data, metadata });
        } catch (error) {
          console.warn("保存桂芬儿本地唤醒模型缓存失败，本次仍可正常使用：", error);
        }
      }

      this.spotter = await this.createSpotter({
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

  private raiseFault(code: string, error: unknown): void {
    if (this.disposed) return;
    const message = error instanceof Error ? error.message : "本地唤醒引擎发生故障";
    if (this.fault?.code === code && this.fault.message === message) return;
    const fault: CapabilityFault = {
      code,
      message,
      recoverable: true,
    };
    this.fault = fault;
    this.emit({ type: "fault-raised", currentState: this.state, fault });
  }

  private clearFault(): void {
    if (!this.fault) return;
    this.fault = null;
    this.emit({ type: "fault-cleared", currentState: this.state });
  }

  private emit(event: CapabilityEvent<WakeWordState>): void {
    if (this.disposed) return;
    for (const listener of this.eventListeners) listener(event);
  }

  private setState(state: WakeWordState): void {
    if (this.state === state) return;
    const previousState = this.state;
    this.state = state;
    this.callbacks.onStateChange?.(state);
    this.emit({ type: "state-changed", previousState, currentState: state });
  }
}
