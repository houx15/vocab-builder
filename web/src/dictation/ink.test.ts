import { expect, it } from 'vitest'
import { missingBox, overlaps, tickBox } from './ink'

const word = { page: 1, x: 700, y: 100, width: 120, height: 40 }

it('puts a tick after the last letter, or above it when the next column is close', () => {
  for (const aspect of [0.6, 1, 1.6]) {
    expect(tickBox(word, [word], aspect)!.x).toBeGreaterThan(820)
    const next = { ...word, x: 823 }
    const tick = tickBox(word, [word, next], aspect)!
    expect(tick.y + tick.height).toBeLessThan(word.y)
    expect(overlaps(tick, next) + overlaps(tick, word)).toBe(0)
  }
})

it('leaves no tick if there is no free space and circles the gap before a meaning', () => {
  expect(tickBox(word, [{ ...word, x: 0, y: 0, width: 1000, height: 1000 }], 1)).toBeNull()
  const meaning = { ...word, y: 150 }
  const gap = missingBox(word, meaning, 1)
  expect(gap.x + gap.width).toBeLessThan(meaning.x)
  expect(overlaps(gap, meaning)).toBe(0)
})
