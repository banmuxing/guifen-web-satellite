/** Calculate RMS level of browser-processed microphone PCM in dBFS. */
export function calculateRmsDbfs(samples: Float32Array): number {
  if (samples.length === 0) return -100;
  let power = 0;
  for (let i = 0; i < samples.length; i += 1) power += samples[i] * samples[i];
  const meanPower = power / samples.length;
  return Math.max(-100, 10 * Math.log10(Math.max(meanPower, 1e-10)));
}
