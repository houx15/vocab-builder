import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { ContentPackSchema } from '../../gen/content.zod'
import { mcChoices } from './MCQuestion'

const dir = resolve(__dirname, '../../../../content/tb1/tb1-g3a-u1')
const pack = ContentPackSchema.parse(JSON.parse(readFileSync(resolve(dir, readdirSync(dir).find((f) => f.startsWith('pack.'))!), 'utf8')))
const base = pack.words[0]

it('falls back to the unit’s other words when the pack lists no options', () => {
  const cs = mcChoices(pack, { ...base, reviewDistractors: { ...base.reviewDistractors, meaningOptions: [], wordOptions: [] } }, 'meaning_word')
  expect(cs).toHaveLength(4)
  expect(cs.filter((c) => c.correct).map((c) => c.value)).toEqual([base.text])
  expect(cs.every((c) => pack.words.some((w) => w.id === c.key))).toBe(true)
})

it('uses the word’s own options: glosses for word→meaning, English words for meaning→word', () => {
  const word = {
    ...base,
    text: 'tall',
    zh: '高的',
    reviewDistractors: {
      ...base.reviewDistractors,
      meaningOptions: [{ text: 'tail', zh: '尾巴' }, { text: 'tell', zh: '告诉' }, { text: 'ball', zh: '球' }],
      wordOptions: [{ text: 'long', zh: '长的' }, { text: 'big', zh: '大的' }, { text: 'tell', zh: '告诉' }],
    },
  }
  const wm = mcChoices(pack, word, 'word_meaning')
  expect(wm.map((c) => c.value).sort()).toEqual(['告诉', '尾巴', '球', '高的'].sort())
  expect(wm.every((c) => c.kind === 'zh')).toBe(true)
  expect(wm.find((c) => c.correct)!.value).toBe('高的')
  expect(wm.filter((c) => !c.correct).map((c) => c.key)).toEqual(expect.arrayContaining(['opt:tail', 'opt:tell', 'opt:ball']))

  const mw = mcChoices(pack, word, 'meaning_word')
  expect(mw.map((c) => c.value).sort()).toEqual(['big', 'long', 'tall', 'tell'])
  expect(mw.find((c) => c.correct)!.value).toBe('tall')
})

it('carries the word class on every option, and prefers distractors of the same class', () => {
  const noun = pack.words.find((w) => w.pos === 'n.')!
  const cs = mcChoices(pack, { ...noun, reviewDistractors: { ...noun.reviewDistractors, meaningOptions: [], wordOptions: [] } }, 'meaning_word')
  expect(cs.every((c) => c.pos === pack.words.find((w) => w.id === c.key)!.pos)).toBe(true)
  const nouns = pack.words.filter((w) => w.pos === 'n.').length
  expect(cs.filter((c) => c.pos === 'n.')).toHaveLength(Math.min(4, nouns))

  const own = mcChoices(pack, {
    ...noun,
    reviewDistractors: { ...noun.reviewDistractors, wordOptions: [{ text: 'tell', zh: '告诉', pos: 'v.' }, { text: 'big', zh: '大的', pos: 'adj.' }, { text: 'ball', zh: '球' }] },
  }, 'meaning_word')
  expect(Object.fromEntries(own.map((c) => [c.value, c.pos]))).toEqual({ [noun.text]: 'n.', tell: 'v.', big: 'adj.', ball: undefined })
})
