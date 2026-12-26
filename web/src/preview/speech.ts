// This is a local check for a non-silent attempt, not a pronunciation score.
// The recorder gets no upload metadata. The blob URL is revoked on unmount.
export function hasSpeech(samples: Float32Array, rate: number): boolean {
  const frame = Math.max(1, Math.round(rate / 50))
  let audible = 0
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let power = 0
    for (let j = i; j < i + frame; j++) power += samples[j] ** 2
    if (power / frame > 0.00004 && ++audible >= 5) return true
  }
  return false
}
