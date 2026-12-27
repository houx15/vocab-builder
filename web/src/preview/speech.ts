// Detect sustained voiced sound, not words or pronunciation. Only counters
// survive a frame. Periodicity rejects broadband noise and short transients.
export function voiced(frame: Float32Array, rate: number) {
  let power = 0
  let sum = 0
  for (const n of frame) { sum += n; power += n * n }
  if (power / frame.length - (sum / frame.length) ** 2 < .00005) return false
  const step = Math.max(1, Math.floor(rate / 8000))
  for (let lag = Math.floor(rate / 550); lag <= rate / 85; lag += step) {
    let cross = 0, energy = 0
    for (let i = lag; i < frame.length; i += step) {
      const a = frame[i], b = frame[i-lag]
      cross += a * b
      energy += a*a + b*b
    }
    if (2 * cross > .62 * energy) return true
  }
  return false
}

export function requiredVoiceMs(text: string) {
  return Math.min(6000, Math.max(300, text.trim().split(/\s+/).length * 95))
}
