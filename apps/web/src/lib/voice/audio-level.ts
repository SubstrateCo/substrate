export function audioLevel(samples: Float32Array) {
  if (!samples.length) return 0;
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  const rms = Math.sqrt(energy / samples.length);
  const decibels = 20 * Math.log10(Math.max(rms, 0.000001));
  return Math.max(0, Math.min(1, (decibels + 48) / 36));
}

export function smoothAudioLevel(previous: number, next: number, elapsed: number) {
  const duration = next > previous ? 0.035 : 0.095;
  return previous + (next - previous) * (1 - Math.exp(-elapsed / duration));
}
