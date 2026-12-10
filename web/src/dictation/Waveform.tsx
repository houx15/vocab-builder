import { Howler } from 'howler'
import { useEffect, useRef } from 'react'

let analyser: AnalyserNode | null = null

/** One analyser on Howler's master output (it is not connected onward, so it only listens). */
function getAnalyser(): AnalyserNode | null {
  if (analyser) return analyser
  const ctx = Howler.ctx
  const master = (Howler as unknown as { masterGain?: GainNode }).masterGain
  if (!ctx || !master) return null
  analyser = ctx.createAnalyser()
  analyser.fftSize = 256
  analyser.smoothingTimeConstant = 0.75
  master.connect(analyser)
  return analyser
}

const BARS = 32

/**
 * The only thing on screen while a word plays (design §4.2): bars that follow the real audio,
 * and a slow idle swell while waiting, so the screen is never blank and never hints at the word.
 */
export function Waveform({ active, paused }: { active: boolean; paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const state = useRef({ active, paused })
  useEffect(() => { state.current = { active, paused } }, [active, paused])

  useEffect(() => {
    const el = canvas.current
    const g = el?.getContext('2d')
    if (!el || !g) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const data = new Uint8Array(128)
    const level = new Float32Array(BARS)
    let raf = 0
    const draw = (t: number) => {
      const dpr = window.devicePixelRatio || 1
      const w = el.clientWidth, h = el.clientHeight
      if (el.width !== w * dpr || el.height !== h * dpr) { el.width = w * dpr; el.height = h * dpr }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const a = state.current.active && !state.current.paused ? getAnalyser() : null
      if (a) a.getByteFrequencyData(data)
      const gap = 6
      const bw = (w - gap * (BARS - 1)) / BARS
      for (let i = 0; i < BARS; i++) {
        // mirror around the centre so the shape is symmetric
        const k = Math.abs(i - (BARS - 1) / 2) / (BARS / 2)
        let target: number
        if (a) target = (data[Math.floor((1 - k) * 40) + 2] / 255) * (1 - k * 0.35)
        else if (state.current.paused || reduce) target = 0.06
        else target = 0.08 + 0.07 * (1 + Math.sin(t / 650 + i * 0.45)) * (1 - k * 0.5)
        level[i] += (target - level[i]) * 0.25
        const bh = Math.max(6, level[i] * h * 0.92)
        g.fillStyle = a ? '#315648' : '#9fb7a9'
        const x = i * (bw + gap), y = (h - bh) / 2
        g.beginPath()
        g.roundRect(x, y, bw, bh, Math.min(bw / 2, 6))
        g.fill()
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  return <canvas ref={canvas} className="dictation-wave" aria-hidden="true" />
}
