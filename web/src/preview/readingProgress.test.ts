import { afterEach, expect, it } from 'vitest'
import { hasSpeech } from './speech'
import { hasFinishedReading, readingKey, readingState, taskSentences } from './readingProgress'
import { bookSpreads } from './spreads'
import type { PreviewUnit } from './content'

afterEach(() => localStorage.clear())

it('keeps the cover single, pairs consecutive pages and never pairs across a gap', () => {
  expect(bookSpreads([1, 2, 3, 4], true, true)).toEqual([[0], [1, 2], [3]])
  expect(bookSpreads([4, 5, 6, 9, 10], true, false)).toEqual([[0, 1], [2], [3, 4]])
  expect(bookSpreads([1, 2], false, false)).toEqual([[0], [1]])
})

it('excludes appendix entries from a task but keeps vocabulary on lesson pages', () => {
  const unit = { words: [{ glossaryOnlyExample: true, exampleSentenceId: 'c' }], sections: [
    { title: 'Talk', sentences: [{ id: 'a' }, { id: 'b' }] },
    { title: 'Extra', sentences: [{ id: 'c' }] },
    { title: '单元词汇表 (1)', sentences: [{ id: 'd' }] },
  ] } as PreviewUnit
  expect(taskSentences(unit).map(s => s.id)).toEqual(['a', 'b'])
})

it('merges only this child’s matching sentences, and requires a complete server acknowledgement', () => {
  const ids = ['s1', 's2']
  const key = readingKey(ids)
  localStorage.setItem('vb.reading.a.g3-u1', JSON.stringify({ key, read: [0, 0, 2] }))
  const partial = { key, read: [1] }
  const state = readingState('a', 'g3-u1', ids, partial)
  expect(state.done.size).toBe(2)
  expect(state.complete).toBe(false)
  expect(readingState('b', 'g3-u1', ids, partial).done.size).toBe(1)
  expect(readingState('a', 'g3-u1', ['s2','s1'], partial).done.size).toBe(0)
  expect(readingState('a', 'g3-u1', ids, { key, read: [0, 1] }).complete).toBe(true)
})

it('does not count a silent clip or a short mic pop as reading', () => {
  const pcm = new Float32Array(16000)
  expect(hasSpeech(pcm, 16000)).toBe(false)
  pcm[8] = 1
  expect(hasSpeech(pcm, 16000)).toBe(false)
  pcm.fill(.08, 2500, 5000)
  expect(hasSpeech(pcm, 16000)).toBe(true)
})

it('shows a completion label only after all the unit’s lines are present', () => {
  expect(hasFinishedReading({ total: 3, read: [1, 0, 2] })).toBe(true)
  expect(hasFinishedReading({ total: 3, read: [0, 0, 2] })).toBe(false)
  expect(hasFinishedReading({ total: 3, read: [0, 2, 3] })).toBe(false)
  expect(hasFinishedReading(undefined)).toBe(false)
})
