import type { AudioPayload } from "../../core/AudioPayload.ts";
import type { ASRProvider, ASRRequest, ASRResult } from "../../services/asr/ASRProvider";

export interface DecodedAudioBuffer {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export type BrowserAudioDecoder = (bytes: ArrayBuffer) => Promise<DecodedAudioBuffer>;

function createAbortError(): Error {
  const error = new Error("音频格式转换已取消");
  error.name = "AbortError";
  return error;
}

async function decodeWithWebAudio(bytes: ArrayBuffer): Promise<DecodedAudioBuffer> {
  if (typeof AudioContext === "undefined") {
    throw new Error("当前浏览器不支持 Web Audio，无法将录音转换为 SenseVoice 所需的 WAV 格式");
  }

  const context = new AudioContext();
  try {
    return await context.decodeAudioData(bytes.slice(0));
  } finally {
    if (context.state !== "closed") {
      try { await context.close(); } catch { /* The decoder context is already being released. */ }
    }
  }
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

/** Encode decoded browser audio as mono PCM16 WAV without uploading the source recording. */
export function encodeMonoPcm16Wav(audio: DecodedAudioBuffer): ArrayBuffer {
  if (!Number.isFinite(audio.sampleRate) || audio.sampleRate <= 0 ||
      !Number.isInteger(audio.length) || audio.length <= 0 ||
      !Number.isInteger(audio.numberOfChannels) || audio.numberOfChannels <= 0) {
    throw new Error("浏览器解码得到的音频参数无效，无法生成 WAV");
  }

  const dataLength = audio.length * 2;
  const output = new ArrayBuffer(44 + dataLength);
  const view = new DataView(output);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataLength, true);

  const channels = Array.from(
    { length: audio.numberOfChannels },
    (_, channel) => audio.getChannelData(channel),
  );
  let offset = 44;
  for (let frame = 0; frame < audio.length; frame += 1) {
    let mixed = 0;
    for (const channel of channels) mixed += channel[frame] ?? 0;
    mixed /= channels.length;
    const clamped = Math.max(-1, Math.min(1, mixed));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return output;
}

function isFunAsrNativeAudio(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  return normalized === "audio/wav"
    || normalized === "audio/x-wav"
    || normalized === "audio/wave"
    || normalized === "audio/mpeg"
    || normalized === "audio/mp3"
    || normalized === "audio/flac"
    || normalized === "audio/x-flac";
}

/**
 * Browser boundary adapter for the FunASR GGUF CLI wrapper.
 * Chromium MediaRecorder commonly emits WebM/Opus; the upstream native
 * decoder accepts WAV/MP3/FLAC, so unsupported browser containers are decoded
 * locally and re-encoded as WAV before the request leaves the browser.
 */
export class BrowserWavASRProvider implements ASRProvider {
  readonly id: string;
  readonly name: string;
  private readonly delegate: ASRProvider;
  private readonly decode: BrowserAudioDecoder;

  constructor(delegate: ASRProvider, decode: BrowserAudioDecoder = decodeWithWebAudio) {
    this.delegate = delegate;
    this.decode = decode;
    this.id = delegate.id;
    this.name = delegate.name;
  }

  async transcribe(request: ASRRequest): Promise<ASRResult> {
    if (request.signal?.aborted) throw createAbortError();
    if (isFunAsrNativeAudio(request.audio.mimeType)) {
      return this.delegate.transcribe(request);
    }

    const decoded = await this.decode(request.audio.bytes);
    if (request.signal?.aborted) throw createAbortError();

    const audio: AudioPayload = {
      ...request.audio,
      bytes: encodeMonoPcm16Wav(decoded),
      mimeType: "audio/wav",
      sampleRate: decoded.sampleRate,
      channels: 1,
    };
    return this.delegate.transcribe({ ...request, audio });
  }
}
