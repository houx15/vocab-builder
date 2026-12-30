import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ContentPackSchema } from '../gen/content.zod'
import { MOCK_CONFIG } from '../lib/session'
import { buildPlan, blankRoundsFor, confusablePairs, discriminationRounds, groupsOf } from './plan'
import { chooseBlanks } from './blanks'

const dir = resolve(__dirname, '../../../content/tb1/tb1-g3a-u1')
const file = readdirSync(dir).find((f) => f.startsWith('pack.'))!
const pack = ContentPackSchema.parse(JSON.parse(readFileSync(resolve(dir, file), 'utf8')))
const word = (t: string) => pack.words.find((w) => w.text === t)!

describe('buildPlan', () => {
  const plan = buildPlan(pack, MOCK_CONFIG)

  it('groups words by GROUP_SIZE and ends each group with a quiz', () => {
    const gq = plan.filter((s) => s.k === 'GQ')
    expect(gq).toHaveLength(Math.ceil(pack.words.length / MOCK_CONFIG.groupSize))
  })

  it('balances group sizes so no group is a lone word', () => {
    const fake = (n: number) => ({ ...pack, words: Array.from({ length: n }, (_, i) => ({ ...pack.words[0], id: String(i) })) })
    const sizes = (n: number) => groupsOf(fake(n), MOCK_CONFIG).map((g) => g.length)
    expect(sizes(11)).toEqual([4, 4, 3])
    expect(sizes(6)).toEqual([3, 3])
    expect(sizes(5)).toEqual([5])
    expect(sizes(13)).toEqual([5, 4, 4])
  })

  it('part 1 is word by word (S1 then S2 per word)', () => {
    const first = plan.slice(0, 4).map((s) => s.k)
    expect(first).toEqual(['S1', 'S2', 'S1', 'S2'])
  })

  it('sight words (a, I, the) skip S2, S3 and S4 but keep S1 and S5', () => {
    for (const t of ['a', 'I', 'the']) {
      const id = word(t).id
      expect(plan.some((s) => ['S2', 'S3', 'S4'].includes(s.k) && 'w' in s && s.w === id)).toBe(false)
      expect(plan.some((s) => s.k === 'S1' && s.w === id)).toBe(true)
      expect(plan.some((s) => s.k === 'S5' && s.w === id)).toBe(true)
    }
  })

  it('part 2 runs stage by stage: all S3 before S4 before S5 inside a group', () => {
    const g0 = plan.filter((s) => 'g' in s && s.g === 0).map((s) => s.k)
    const lastS3 = g0.lastIndexOf('S3')
    const firstS4 = g0.indexOf('S4')
    const lastS4 = g0.lastIndexOf('S4')
    const firstS5 = g0.indexOf('S5')
    expect(lastS3).toBeLessThan(firstS4)
    expect(lastS4).toBeLessThan(firstS5)
  })

  it('skips S3/S4 for single-block words (a, I)', () => {
    for (const t of ['a', 'I']) {
      const id = word(t).id
      expect(plan.some((s) => (s.k === 'S3' || s.k === 'S4') && s.w === id)).toBe(false)
      expect(plan.some((s) => s.k === 'S5' && s.w === id)).toBe(true)
    }
  })

  it('does 2 blank rounds for 3+ blocks, 1 round for 2 blocks', () => {
    expect(blankRoundsFor(word('sheep'), MOCK_CONFIG)).toBe(2)
    expect(blankRoundsFor(word('the'), MOCK_CONFIG)).toBe(0) // sight word
    expect(blankRoundsFor(word('rabbit'), MOCK_CONFIG)).toBe(2)
    expect(blankRoundsFor(word('a'), MOCK_CONFIG)).toBe(0)
  })

  it('includes S6 only for words with confusables, then unit quiz, then texts, then DONE', () => {
    expect(confusablePairs(pack)).toHaveLength(1)
    const ks = plan.map((s) => s.k)
    expect(ks.indexOf('S6')).toBeLessThan(ks.indexOf('UQ'))
    expect(ks.indexOf('UQ')).toBeLessThan(ks.indexOf('T1'))
    expect(ks[ks.length - 1]).toBe('DONE')
  })
})

describe('chooseBlanks', () => {
  const none = { byGrapheme: {}, byType: {} }
  it('follows defaultBlankOrder by default', () => {
    expect(chooseBlanks(word('sheep'), 1, none, MOCK_CONFIG)).toEqual([1])
    expect(chooseBlanks(word('sheep'), 2, none, MOCK_CONFIG)).toEqual([0, 1])
  })
  it('prioritises a weak grapheme above the threshold with enough attempts', () => {
    const stats = { byGrapheme: { p: { attempts: 6, errors: 3 } }, byType: {} }
    expect(chooseBlanks(word('sheep'), 1, stats, MOCK_CONFIG)).toEqual([2])
  })
  it('ignores weak stats below the minimum attempts', () => {
    const stats = { byGrapheme: { p: { attempts: 4, errors: 4 } }, byType: {} }
    expect(chooseBlanks(word('sheep'), 1, stats, MOCK_CONFIG)).toEqual([1])
  })
  it('never blanks the whole word', () => {
    expect(chooseBlanks(word('the'), 2, none, MOCK_CONFIG)).toHaveLength(1)
  })
})

import { sameMeaning } from './stages/MCQuestion'
describe('sameMeaning', () => {
  it('treats bracket notes and alternatives as the same meaning', () => {
    expect(sameMeaning('一', '一（个）')).toBe(true)
    expect(sameMeaning('这个；那个', '那个')).toBe(true)
    expect(sameMeaning('猫（复数）', '猫')).toBe(true)
    expect(sameMeaning('绵羊', '船')).toBe(false)
  })
})

describe('discrimination round identity ignores picture order', () => {
  function check(p: typeof pack) {
    const pairs = confusablePairs(p)
    const rounds = discriminationRounds(p)
    const keys = rounds.map(({ a, b }) => [a.id, b.id].sort().join('|'))
    const questions = keys.map((k, i) => k + ':' + rounds[i].target.id)
    expect(new Set(questions).size).toBe(rounds.length)
    expect(rounds).toHaveLength(pairs.length * 2)
    if (pairs.length > 1) expect(keys.every((k, i) => k !== keys[i - 1])).toBe(true)
  }
  it('tests both sides even for one pair', () => check(pack))
  it.skipIf(!process.env.STAGED_BOOKS)('checks every shipped pack', () => {
    const base = resolve(process.env.STAGED_BOOKS!, 'content')
    const index = JSON.parse(readFileSync(resolve(base, 'pep-test/index.json'), 'utf8'))
    for (const unit of index.units) check(ContentPackSchema.parse(JSON.parse(readFileSync(resolve(base, unit.pack), 'utf8'))))
  })
})
