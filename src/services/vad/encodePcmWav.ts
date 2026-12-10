/**
 * 将单声道 Float32 PCM 帧编码为 16-bit PCM WAV。
 * 仅在本地内存中编码，不涉及网络请求。
 */
export function encodeMonoPcm16Wav(
  frames: readonly Float32Array[],
  sampleRate: number,
): Blob {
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

  return new Blob([buffer], { type: "audio/wav" });
}
