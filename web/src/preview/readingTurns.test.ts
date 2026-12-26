import { expect, it } from 'vitest'
import { readingTurns, turnDone, turnWords } from './readingTurns'
import type { PreviewSentence, PreviewUnit } from './content'

const line = { pdfPage: 4, boxes: [[0, 0, 1, 1]], semanticChunks: [], speaker: 'A' }
const lines = [
  { ...line, id: 'a', text: 'Hi!', zh: '嗨！', audio: 'hi.mp3', targets: [],
    turn: { count: 2, text: 'Hi! My kite glows.', audio: 'whole.mp3', boxes: line.boxes } },
  { ...line, id: 'b', text: 'My kite glows.', zh: '我的风筝会发光。', audio: 'kite.mp3',
    targets: [{ wordId: 'my' }, { wordId: 'kite' }, { wordId: 'my' }] },
  { ...line, id: 'c', text: 'Hi!', zh: '嗨！', audio: 'reply.mp3', targets: [], speaker: 'B' },
] as PreviewSentence[]

it('plays and saves the whole bubble, collecting words once in spoken order', () => {
  const [first, reply] = readingTurns(lines)
  expect(first).toMatchObject({ audio: 'whole.mp3', partIds: ['a', 'b'], zh: '嗨！我的风筝会发光。' })
  expect(reply).toMatchObject({ audio: 'reply.mp3', partIds: ['c'] })
  expect(turnDone(first, new Set(['a']))).toBe(false)
  expect(turnDone(first, new Set(['a', 'b']))).toBe(true)
  const unit = { words: [{ id: 'kite', text: 'kite' }, { id: 'my', text: 'my' }] } as PreviewUnit
  expect(turnWords(unit, first).map(w => w.text)).toEqual(['my', 'kite'])
})

it('never combines different speakers or pages, and accepts previous ungrouped editions', () => {
  expect(() => readingTurns([lines[0], { ...lines[1], speaker: 'B' }])).toThrow()
  expect(() => readingTurns([lines[0], { ...lines[1], pdfPage: 5 }])).toThrow()
  expect(readingTurns([{ ...lines[0], turn: undefined }, lines[1]])).toHaveLength(2)
})
