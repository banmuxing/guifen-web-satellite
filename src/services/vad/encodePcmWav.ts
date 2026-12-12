import type { AudioPayload } from "../../core/AudioPayload.ts";

/**
 * 将单声道 Float32 PCM 帧编码为 16-bit PCM WAV。
 * 仅在本地内存中编码，不涉及网络请求。
 */
export function encodeMonoPcm16Wav(
  frames: readonly Float32Array[],
  sampleRate: number,
): AudioPayload {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error("WAV sampleRate 必须是大于 0 的有限数值");
  }

  const totalSamples = frames.reduce((total, frame) => total + frame.length, 0);
  if (!Number.isSafeInteger(totalSamples) || totalSamples <= 0) {
    throw new Error("WAV 编码需要至少一个有效 PCM 样本");
  }

  const bytesPerSample = 2;
  const dataSize = totalSamples * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (const frame of frames) {
    for (let index = 0; index < frame.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, frame[index] ?? 0));
      const pcm = sample < 0
        ? Math.round(sample * 0x8000)
        : Math.round(sample * 0x7fff);
      view.setInt16(offset, pcm, true);
      offset += bytesPerSample;
    }
  }

  return { bytes: buffer, mimeType: "audio/wav", durationMs: totalSamples / sampleRate * 1000, sampleRate, channels: 1 };
}


/**
 * Remove the leading wake phrase from a locally encoded mono PCM16 WAV.
 * offsetMs is measured from the beginning of the WAV payload, not the VAD onset.
 * Returns null when less than minRemainingMs of command audio remains.
 */
export async function trimMonoPcm16Wav(
  audio: AudioPayload,
  offsetMs: number,
  minRemainingMs = 250,
): Promise<AudioPayload | null> {
  if (!Number.isFinite(offsetMs) || offsetMs < 0 || !Number.isFinite(minRemainingMs) || minRemainingMs < 0) {
    throw new RangeError("WAV 裁剪时间必须是非负有限数值");
  }

  const source = audio.bytes;
  const view = new DataView(source);
  const ascii = (offset: number, length: number) =>
    String.fromCharCode(...new Uint8Array(source, offset, length));

  if (source.byteLength < 44 || ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE") {
    throw new Error("无法裁剪：音频不是有效的 PCM WAV");
  }

  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataOffset = 12;
  let dataSize = 0;

  while (dataOffset + 8 <= source.byteLength) {
    const chunkId = ascii(dataOffset, 4);
    const chunkSize = view.getUint32(dataOffset + 4, true);
    const payloadOffset = dataOffset + 8;
    if (payloadOffset + chunkSize > source.byteLength) break;

    if (chunkId === "fmt ") {
      const format = view.getUint16(payloadOffset, true);
      channels = view.getUint16(payloadOffset + 2, true);
      sampleRate = view.getUint32(payloadOffset + 4, true);
      bitsPerSample = view.getUint16(payloadOffset + 14, true);
      if (format !== 1) throw new Error("只支持 PCM WAV 裁剪");
    } else if (chunkId === "data") {
      dataOffset = payloadOffset;
      dataSize = chunkSize;
      break;
    }

    dataOffset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  if (!sampleRate || channels !== 1 || bitsPerSample !== 16 || !dataSize) {
    throw new Error("只支持单声道 16-bit PCM WAV 裁剪");
  }

  const bytesPerSample = channels * bitsPerSample / 8;
  const skipBytes = Math.min(dataSize, Math.floor(offsetMs * sampleRate / 1000) * bytesPerSample);
  const remainingBytes = dataSize - skipBytes;
  if (remainingBytes < Math.ceil(minRemainingMs * sampleRate / 1000) * bytesPerSample) return null;

  const output = new ArrayBuffer(44 + remainingBytes);
  const outputView = new DataView(output);
  new Uint8Array(output).set(new Uint8Array(source, 0, 44));
  new Uint8Array(output, 44).set(new Uint8Array(source, dataOffset + skipBytes, remainingBytes));
  outputView.setUint32(4, 36 + remainingBytes, true);
  outputView.setUint32(40, remainingBytes, true);
  return { bytes: output, mimeType: "audio/wav", durationMs: remainingBytes / bytesPerSample / sampleRate * 1000, sampleRate, channels: 1 };
}
