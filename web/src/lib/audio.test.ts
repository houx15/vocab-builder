import { afterEach, describe, expect, it, vi } from 'vitest'

// A minimal Howl stand-in: tests drive its events by hand.
const howls: FakeHowl[] = []
class FakeHowl {
  handlers: { ev: string; fn: () => void }[] = []
  st = 'loading'
  constructor() {
    howls.push(this)
  }
  play() {
    return 1
  }
  stop() {}
  rate() {}
  state() {
    return this.st
  }
  duration() {
    return 1
  }
  once(ev: string, fn: () => void) {
    this.handlers.push({ ev, fn })
  }
  off(ev: string, fn: () => void) {
    this.handlers = this.handlers.filter((h) => !(h.ev === ev && h.fn === fn))
  }
  emit(ev: string) {
    const hs = this.handlers.filter((h) => h.ev === ev)
    this.handlers = this.handlers.filter((h) => h.ev !== ev)
    hs.forEach((h) => h.fn())
  }
}
vi.mock('howler', () => ({ Howl: FakeHowl, Howler: { ctx: null } }))

const { play } = await import('./audio')

afterEach(() => {
  vi.useRealTimers()
  howls.length = 0
})

describe('play', () => {
  it('resolves when the sound fails to load, and the next play retries the file', async () => {
    const p = play('/a.mp3')
    howls[0].emit('loaderror')
    await p
    void play('/a.mp3')
    expect(howls).toHaveLength(2)
  })

  it('gives up on a sound that never loads, so a stage cannot hang', async () => {
    vi.useFakeTimers()
    let done = false
    void play('/slow.mp3').then(() => (done = true))
    await vi.advanceTimersByTimeAsync(7000)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1500)
    expect(done).toBe(true)
  })

  it('resolves after the sound length plus a margin if "end" never comes', async () => {
    vi.useFakeTimers()
    let done = false
    void play('/b.mp3').then(() => (done = true))
    howls[0].st = 'loaded'
    howls[0].emit('load')
    await vi.advanceTimersByTimeAsync(2500)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(done).toBe(true)
  })
})
