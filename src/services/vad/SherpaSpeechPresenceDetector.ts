import { createVad, initVADModule, type VadInstance } from "@sherpaw/vad";

export const SHERPA_VAD_SAMPLE_RATE = 16000;
export const SHERPA_VAD_WINDOW_SIZE = 512;
// Served by the same origin; the Docker image downloads this official model at build time.
export const SHERPA_VAD_MODEL_URL = "/models/silero_vad_v5.onnx";
let runtimeModelSequence = 0;

export interface SpeechPresenceRuntime {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  reset(): void;
  free(): void;
}

export interface SpeechPresenceResult {
  speechDetected: boolean;
  processedFrames: number;
  inferenceDurationMs: number;
}

export interface SherpaSpeechPresenceOptions {
  modelUrl?: string;
  fetcher?: typeof fetch;
  /** Test seam; production uses the official Sherpa-ONNX WASM runtime. */
  runtimeFactory?: () => Promise<SpeechPresenceRuntime>;
}

async function createOfficialRuntime(
  modelUrl: string,
  fetcher: typeof fetch,
): Promise<SpeechPresenceRuntime> {
  const [module, response] = await Promise.all([
    initVADModule(),
    fetcher(modelUrl, { cache: "force-cache" }),
  ]);

  if (!response.ok) {
    throw new Error(`本地人声模型下载失败：HTTP ${response.status}`);
  }

  const modelBytes = new Uint8Array(await response.arrayBuffer());
  if (modelBytes.length === 0) {
    throw new Error("本地人声模型文件为空");
  }

  const modelFilename = `silero_vad_v5_${++runtimeModelSequence}.onnx`;\n  module.FS_createDataFile("/", modelFilename, modelBytes, true, true, true);

  const vad: VadInstance = createVad(module, {
    sileroVad: {
      model: `/${modelFilename}`,
      threshold: 0.5,
      minSilenceDuration: 0.3,
      minSpeechDuration: 0.15,
      maxSpeechDuration: 20,
      windowSize: SHERPA_VAD_WINDOW_SIZE,
    },
    sampleRate: SHERPA_VAD_SAMPLE_RATE,
    numThreads: 1,
    provider: "cpu",
    debug: 0,
    bufferSizeInSeconds: 20,
  });

  return vad;
}

/**
 * Experimental local speech-presence classifier.
 *
 * Input must be mono Float32 PCM at 16 kHz. Audio is processed in Sherpa's
 * required 512-sample (32 ms) windows. This class does not access a microphone,
 * upload audio, or alter the existing RMS VAD pipeline.
 */
export class SherpaSpeechPresenceDetector {
  private runtime: SpeechPresenceRuntime | null = null;
  private loading: Promise<void> | null = null;
  private pending = new Float32Array(0);
  private readonly modelUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly runtimeFactory?: () => Promise<SpeechPresenceRuntime>;

  constructor(options: SherpaSpeechPresenceOptions = {}) {
    this.modelUrl = options.modelUrl ?? SHERPA_VAD_MODEL_URL;
    this.fetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.runtimeFactory = options.runtimeFactory;
  }

  get isReady(): boolean {
    return this.runtime !== null;
  }

  async load(): Promise<void> {
    if (this.runtime) return;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      this.runtime = this.runtimeFactory
        ? await this.runtimeFactory()
        : await createOfficialRuntime(this.modelUrl, this.fetcher);
    })();

    try {
      await this.loading;
    } catch (error) {
      this.runtime = null;
      throw error;
    } finally {
      this.loading = null;
    }
  }

  processAudio(samples: Float32Array): SpeechPresenceResult {
    if (!this.runtime) {
      throw new Error("本地人声检测模型尚未就绪");
    }

    if (samples.length === 0) {
      return { speechDetected: this.runtime.isDetected(), processedFrames: 0, inferenceDurationMs: 0 };
    }

    const joined = new Float32Array(this.pending.length + samples.length);
    joined.set(this.pending);
    joined.set(samples, this.pending.length);

    let offset = 0;
    let processedFrames = 0;
    const startedAt = performance.now();

    while (offset + SHERPA_VAD_WINDOW_SIZE <= joined.length) {
      const frame = joined.subarray(offset, offset + SHERPA_VAD_WINDOW_SIZE);
      this.runtime.acceptWaveform(frame);
      offset += SHERPA_VAD_WINDOW_SIZE;
      processedFrames += 1;
    }

    this.pending = joined.slice(offset);

    return {
      speechDetected: this.runtime.isDetected(),
      processedFrames,
      inferenceDurationMs: performance.now() - startedAt,
    };
  }

  reset(): void {
    this.pending = new Float32Array(0);
    this.runtime?.reset();
  }

  dispose(): void {
    this.runtime?.free();
    this.runtime = null;
    this.pending = new Float32Array(0);
  }
}
