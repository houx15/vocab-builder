import { describe, expect, it } from 'vitest'
import type { Pack, Sentence } from '../lib/content'
import { tokensFor } from './tokens'

describe('PEP reading targets', () => {
  it('groups a phrase for word exercises while retaining its two timings for listening', () => {
    const pack = { words: [{ id: 'panda', text: 'panda' }, { id: 'red-panda', text: 'red panda' }] } as Pack
    const sentence = {
      text: 'A red panda!',
      targetWordIds: ['panda', 'red-panda'],
      wordTimings: [
        { token: 'A', startMs: 0, endMs: 100 },
        { token: 'red', startMs: 100, endMs: 300 },
        { token: 'panda', startMs: 300, endMs: 600 },
      ],
    } as Sentence
    expect(tokensFor(pack, sentence)[1]).toMatchObject({
      core: 'red panda', trail: '!', wordId: 'red-panda', timing: { startMs: 100, endMs: 600 },
    })
    expect(tokensFor(pack, sentence, false).map((token) => token.core)).toEqual(['A', 'red', 'panda'])
  })

  it('links inflections and curly apostrophes to the vocabulary entry', () => {
    const pack = { words: [{ id: 'plant', text: 'plant' }, { id: 'clock', text: "o'clock" }] } as Pack
    const sentence = { text: 'Water the plants at three o’clock.', targetWordIds: ['plant', 'clock'], wordTimings: [] } as Sentence
    expect(tokensFor(pack, sentence).flatMap((token) => token.wordId ? [[token.core, token.wordId]] : []))
      .toEqual([['plants', 'plant'], ['o’clock', 'clock']])
  })

  it('highlights verified irregular forms without changing the text', () => {
    const pack = { words: [
      { id: 'child', text: 'child', inflectedForms: ['children'] },
      { id: 'go', text: 'go', inflectedForms: ['went'] },
      { id: 'fly-a-kite', text: 'fly a kite', inflectedForms: ['flew kites'] },
    ] } as Pack
    const sentence = {
      text: 'The children went to the park and flew kites.',
      targetWordIds: ['child', 'go', 'fly-a-kite'],
      wordTimings: [],
    } as Sentence
    expect(tokensFor(pack, sentence).flatMap((token) => token.wordId ? [[token.core, token.wordId]] : []))
      .toEqual([['children', 'child'], ['went', 'go'], ['flew kites', 'fly-a-kite']])
  })
})
