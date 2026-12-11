import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AROUND_SENTENCE_MS, BETWEEN_READINGS_MS, DictationPlayer, LEAD_IN_MS, type PlayerDeps, type PlayerItem } from './player'

const AUDIO_MS = 700

function setup(items: PlayerItem[], opts: { pos?: number; gapMs?: number; replayLimit?: number | null } = {}) {
  const played: string[] = []
  let stops = 0
  const deps: PlayerDeps = {
    play: (url) => { played.push(url); return new Promise((r) => setTimeout(r, AUDIO_MS)) },
    stop: () => { stops++ },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  }
  const done = vi.fn()
  const p = new DictationPlayer(items, { pos: opts.pos ?? 0, gapMs: opts.gapMs ?? 5000 }, deps, () => {}, done, opts.replayLimit ?? null)
  return { p, played, done, stops: () => stops }
}

const READ_MS = LEAD_IN_MS + AUDIO_MS + BETWEEN_READINGS_MS + AUDIO_MS
const words: PlayerItem[] = [{ audio: 'a' }, { audio: 'b' }, { audio: 'c' }]

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('DictationPlayer', () => {
  it('reads each word twice, waits the gap, then moves on', async () => {
    const { p, played } = setup(words)
    p.start()
    await vi.advanceTimersByTimeAsync(READ_MS)
    expect(played).toEqual(['a', 'a'])
    expect(p.state.mode).toBe('waiting')
    await vi.advanceTimersByTimeAsync(4800)
    expect(p.state.pos).toBe(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(p.state.pos).toBe(1)
    expect(p.state.mode).toBe('reading')
  })

  it('homophones: word, example sentence, word', async () => {
    const { p, played } = setup([{ audio: 'sea', sentenceAudio: 'the sea is blue', homophone: true }])
    p.start()
    await vi.advanceTimersByTimeAsync(READ_MS + AROUND_SENTENCE_MS + AUDIO_MS)
    expect(played).toEqual(['sea', 'the sea is blue', 'sea'])
    expect(p.state.mode).toBe('waiting')
  })

  it('pausing while reading stops the audio and resuming reads the word again', async () => {
    const { p, played } = setup(words)
    p.start()
    await vi.advanceTimersByTimeAsync(LEAD_IN_MS + 100)
    p.pause()
    expect(p.state.mode).toBe('paused')
    await vi.advanceTimersByTimeAsync(20000)
    expect(p.state.pos).toBe(0)
    expect(played).toEqual(['a'])
    p.resume()
    await vi.advanceTimersByTimeAsync(READ_MS)
    expect(played).toEqual(['a', 'a', 'a'])
    expect(p.state.mode).toBe('waiting')
  })

  it('pausing during the countdown keeps the time left', async () => {
    const { p } = setup(words)
    p.start()
    await vi.advanceTimersByTimeAsync(READ_MS + 3000)
    p.pause()
    await vi.advanceTimersByTimeAsync(60000)
    expect(p.state.pos).toBe(0)
    p.resume()
    await vi.advanceTimersByTimeAsync(1900)
    expect(p.state.pos).toBe(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(p.state.pos).toBe(1)
  })

  it('next skips the wait; after the last word it is done', async () => {
    const { p, done } = setup(words)
    p.start()
    p.next()
    p.next()
    expect(p.state.pos).toBe(2)
    p.next()
    expect(p.state.mode).toBe('done')
    expect(done).toHaveBeenCalledTimes(1)
    p.next()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('replay reads the current word again and respects the limit', async () => {
    const { p, played } = setup(words, { replayLimit: 1 })
    p.start()
    await vi.advanceTimersByTimeAsync(READ_MS + 1000)
    expect(p.canReplay()).toBe(true)
    p.replay()
    await vi.advanceTimersByTimeAsync(READ_MS)
    expect(played).toEqual(['a', 'a', 'a', 'a'])
    expect(p.state.replays).toEqual([1, 0, 0])
    expect(p.canReplay()).toBe(false)
    p.replay()
    expect(p.state.replays).toEqual([1, 0, 0])
  })

  it('a shorter pace cuts a running countdown', async () => {
    const { p } = setup(words, { gapMs: 15000 })
    p.start()
    await vi.advanceTimersByTimeAsync(READ_MS + 1000)
    p.setGap(6000)
    await vi.advanceTimersByTimeAsync(6100)
    expect(p.state.pos).toBe(1)
  })

  it('resumes at a saved position', async () => {
    const { p, played } = setup(words, { pos: 2 })
    p.start()
    await vi.advanceTimersByTimeAsync(READ_MS)
    expect(played).toEqual(['c', 'c'])
  })

  it('dispose stops everything', async () => {
    const { p, played } = setup(words)
    p.start()
    p.dispose()
    await vi.advanceTimersByTimeAsync(60000)
    expect(played).toEqual([])
    expect(p.state.pos).toBe(0)
  })
})
