import { Howl, Howler } from 'howler'
import { create } from 'zustand'

/** Audio helper: one cached Howl per URL, promise-based playback, iOS/Chrome unlock. */
const cache = new Map<string, Howl>()
let current: { sound: Howl; id: number } | null = null
let unlocked = false
export const useAudioActivity = create(() => ({ playing: false }))

function get(url: string): Howl {
  let h = cache.get(url)
  if (!h) {
    const howl = new Howl({ src: [url], preload: true, html5: false })
    // a failed load is not cached: the next play (or the speaker button) tries again
    howl.once('loaderror', () => {
      if (cache.get(url) === howl) cache.delete(url)
    })
    cache.set(url, howl)
    h = howl
  }
  return h
}

/** Must be called from a user gesture (the 开始 button, spec 9.6). */
export function unlockAudio(): void {
  if (unlocked) return
  unlocked = true
  const ctx = Howler.ctx
  if (ctx && ctx.state === 'suspended') void ctx.resume()
  // play a silent buffer to fully unlock iOS
  if (ctx) {
    const src = ctx.createBufferSource()
    src.buffer = ctx.createBuffer(1, 1, 22050)
    src.connect(ctx.destination)
    src.start(0)
  }
}

export function isAudioUnlocked(): boolean {
  return unlocked
}

/** Preload all URLs; resolves when all loaded (or failed). onProgress gets 0..1. */
export function preload(urls: string[], onProgress?: (p: number) => void, onError?: (url: string) => void): Promise<void> {
  const unique = [...new Set(urls)]
  if (unique.length === 0) return Promise.resolve()
  let done = 0
  return new Promise((resolve) => {
    const tick = () => {
      done++
      onProgress?.(done / unique.length)
      if (done === unique.length) resolve()
    }
    for (const u of unique) {
      const h = get(u)
      if (h.state() === 'loaded') tick()
      else {
        h.once('load', tick)
        h.once('loaderror', () => { onError?.(u); tick() })
      }
    }
  })
}

export function stopAudio(): void {
  const playback = current
  current = null
  if (playback) {
    useAudioActivity.setState({ playing: false })
    playback.sound.stop(playback.id)
  }
}

/** Give up on a sound that has not loaded by then (slow network, CDN miss), so a stage never waits forever. */
const LOAD_WAIT_MS = 8000

/** Play a URL; resolves when playback ends (or is stopped / fails / never loads). */
export function play(url: string, opts: { rate?: number; onStart?: () => void; onFailure?: () => void } = {}): Promise<void> {
  stopAudio()
  const h = get(url)
  return new Promise((resolve) => {
    const id = h.play()
    const playback = { sound: h, id }
    current = playback
    useAudioActivity.setState({ playing: true })
    if (opts.rate) h.rate(opts.rate, id)
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let heartbeat: number | undefined
    let started = false
    const begin = () => {
      if (current !== playback) return
      started = true
      const tick = () => {
        if (current === playback && h.playing(id)) document.dispatchEvent(new Event('study-audio'))
      }
      tick()
      heartbeat = window.setInterval(tick, 1000)
      opts.onStart?.()
    }
    const fail = () => {
      if (current === playback && !started) opts.onFailure?.()
      finish()
    }
    const finish = () => {
      window.clearInterval(heartbeat)
      clearTimeout(watchdog)
      h.off('play', begin, id)
      h.off('end', finish, id)
      h.off('stop', finish, id)
      h.off('playerror', fail, id)
      h.off('loaderror', fail)
      h.off('load', arm)
      if (current === playback) {
        current = null
        useAudioActivity.setState({ playing: false })
        h.stop(id)
      }
      resolve()
    }
    // a safety net in case 'end' never comes: the sound's length plus a margin once loaded
    const arm = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(fail, (h.duration() * 1000) / (opts.rate || 1) + 2000)
    }
    h.once('play', begin, id)
    h.once('end', finish, id)
    h.once('stop', finish, id)
    h.once('playerror', fail, id)
    h.once('loaderror', fail)
    if (h.state() === 'loaded') arm()
    else {
      h.once('load', arm)
      watchdog = setTimeout(fail, LOAD_WAIT_MS)
    }
  })
}

export async function playSequence(urls: string[], gapMs = 250): Promise<void> {
  for (const u of urls) {
    await play(u)
    await sleep(gapMs)
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Short UI sound effects synthesized with WebAudio (no asset files needed). */
export function sfx(kind: 'tap' | 'good' | 'soft' | 'pop' | 'win'): void {
  const ctx = Howler.ctx
  if (!ctx) return
  const now = ctx.currentTime
  const notes: Record<typeof kind, [number, number][]> = {
    tap: [[660, 0.05]],
    pop: [[880, 0.06]],
    soft: [[330, 0.12]],
    good: [[784, 0.08], [1046, 0.12]],
    win: [[523, 0.1], [659, 0.1], [784, 0.1], [1046, 0.25]],
  }
  let t = now
  for (const [freq, dur] of notes[kind]) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = kind === 'soft' ? 'sine' : 'triangle'
    osc.frequency.setValueAtTime(freq, t)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + dur + 0.02)
    t += dur * 0.9
  }
}
