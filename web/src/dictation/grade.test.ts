import { describe, expect, it } from 'vitest'
import { scoreDictation } from './grade'

const marks = (correct: number, wrong: number, blank = 0, unclear = 0) => [
  ...Array(correct).fill('correct'), ...Array(wrong).fill('wrong'), ...Array(blank).fill('blank'), ...Array(unclear).fill('unclear'),
]

describe('scoreDictation', () => {
  it.each([
    [20, 0, 'A+'],
    [19, 1, 'A'],
    [18, 2, 'A'], // exactly 90%
    [17, 3, 'B'],
    [15, 5, 'B'], // exactly 75%
    [14, 6, 'C'],
    [12, 8, 'C'], // exactly 60%
    [11, 9, ''],
    [0, 20, ''],
  ])('%i/20 correct → %s', (c, w, letter) => {
    const s = scoreDictation(marks(c, w) as never)
    expect(s.correct).toBe(c)
    expect(s.total).toBe(20)
    expect(s.grade?.letter).toBe(letter)
  })

  it('the lowest band is encouragement, not a failing letter', () => {
    expect(scoreDictation(marks(1, 9) as never).grade?.label).toBe('继续加油')
  })

  it('blank lines count as not correct, the denominator is every word', () => {
    const s = scoreDictation(marks(9, 0, 1) as never)
    expect([s.correct, s.total, s.grade?.letter]).toEqual([9, 10, 'A'])
  })

  it('no grade while a line waits for the teacher', () => {
    const s = scoreDictation(marks(18, 1, 0, 1) as never)
    expect(s).toMatchObject({ correct: 18, total: 20, pending: 1, grade: null })
  })

  it('empty list has no grade', () => {
    expect(scoreDictation([]).grade).toBeNull()
  })
})
