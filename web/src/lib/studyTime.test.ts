import { expect, it, vi } from 'vitest'
import { observeActivity, studyPart } from './studyTime'

it('measures only visible use, excludes idle gaps and flushes a short last interval', () => {
  vi.useFakeTimers()
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  let ms = 0
  const stop = observeActivity((start, end) => { ms += end - start })
  try {
    vi.advanceTimersByTime(40_000)
    expect(ms).toBe(0)
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(45_000)
    expect(ms).toBe(2_000)
    document.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(1_000)
    visible.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(60_000)
    expect(ms).toBe(3_000)
    visible.mockReturnValue('visible')
    document.dispatchEvent(new Event('input'))
    vi.advanceTimersByTime(2_000)
  } finally { stop(); visible.mockRestore(); vi.useRealTimers() }
  expect(ms).toBe(5_000)
})
it('leaves teacher previews, printing and results untimed', () => {
  expect(['/teacher/content', '/dictation/sheet', '/unit/u/complete', '/home'].map(studyPart)).toEqual(Array(4).fill(undefined))
  expect(['/read/u', '/books/b/preview', '/unit/u', '/dictation/d', '/test/t', '/review'].map(studyPart)).toEqual(['read','read','learn','dictate','test','review'])
})

it('uses elapsed time through a tablet clock change', () => {
  vi.useFakeTimers()
  let ms = 0
  const stop = observeActivity((a,b) => { ms += b-a })
  try {
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(2000)
    vi.setSystemTime(Date.now()+7200000)
    vi.advanceTimersByTime(3000)
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(5000)
    document.dispatchEvent(new Event('keydown'))
    expect(ms).toBe(10000)
  } finally { stop(); vi.useRealTimers() }
})

it('does not bridge a short phone suspension between two interactions', () => {
  vi.useFakeTimers()
  let ms = 0
  const stop = observeActivity((a,b) => { ms += b-a })
  try {
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(800)
    document.dispatchEvent(new Event('freeze'))
    vi.advanceTimersByTime(8000)
    document.dispatchEvent(new Event('resume'))
    document.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(1000)
  } finally { stop(); vi.useRealTimers() }
  expect(ms).toBe(1800)
})

it('credits quiet thinking between actions for 15 seconds but not a long break', () => {
  vi.useFakeTimers()
  let ms = 0
  const stop = observeActivity((a,b) => { ms += b-a })
  try {
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(15000)
    document.dispatchEvent(new Event('keydown'))
    expect(ms).toBe(15000)
    vi.advanceTimersByTime(20000)
    document.dispatchEvent(new Event('keydown'))
    expect(ms).toBeLessThanOrEqual(20000)
  } finally { stop(); vi.useRealTimers() }
})

it('saves a part ending between heartbeats before draining the clock', () => {
  vi.useFakeTimers()
  const times: number[] = []
  const drain = vi.fn()
  const stop = observeActivity((a,b) => times.push(b-a), drain)
  try {
    document.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(700)
    document.dispatchEvent(new Event('study-finish'))
    expect(times).toEqual([700])
    expect(drain).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(10000)
    expect(times).toEqual([700])
  } finally { stop(); vi.useRealTimers() }
})

it('dates the first slice after sleep from the resumed wall clock', () => {
  vi.useFakeTimers()
  const record = vi.fn()
  const stop = observeActivity(record)
  try {
    document.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(800)
    document.dispatchEvent(new Event('freeze'))
    vi.setSystemTime(Date.now() + 8 * 3600000)
    document.dispatchEvent(new Event('resume'))
    const start = Date.now()
    document.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(950)
    stop()
    expect(record).toHaveBeenLastCalledWith(start, start + 950)
  } finally { stop(); vi.useRealTimers() }
})
