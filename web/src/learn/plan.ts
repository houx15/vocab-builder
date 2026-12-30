import { hashString, mulberry32, shuffle } from '../lib/rng'
import type { Pack, Word } from '../lib/content'
import type { LearningConfig } from '../lib/types'

/** One screen-level step of the unit flow (spec 4.1, 5). Quizzes manage their own inner queue. */
export type Step =
  | { k: 'S1' | 'S2' | 'S4' | 'S5'; w: string; g: number }
  | { k: 'S3'; w: string; g: number; round: number }
  | { k: 'GQ'; g: number }
  | { k: 'S6' }
  | { k: 'UQ' }
  | { k: 'T1' | 'T2' | 'T3' | 'T4'; t: string }
  | { k: 'BREAK'; title: string; sub: string }
  | { k: 'DONE' }

export type Part = 'meet' | 'practice' | 'groupQuiz' | 'unit' | 'text' | 'done'

export function partOf(step: Step): Part {
  switch (step.k) {
    case 'S1':
    case 'S2':
      return 'meet'
    case 'S3':
    case 'S4':
    case 'S5':
      return 'practice'
    case 'GQ':
      return 'groupQuiz'
    case 'S6':
    case 'UQ':
      return 'unit'
    case 'DONE':
    case 'BREAK':
      return 'done'
    default:
      return 'text'
  }
}

export const PART_LABEL: Record<Part, string> = {
  meet: '认识新词',
  practice: '练一练',
  groupQuiz: '小测验',
  unit: '单元巩固',
  text: '学课文',
  done: '完成啦',
}

/**
 * Split the unit into ceil(N / GROUP_SIZE) groups of near-equal size, in order
 * (11 words, size 5 → 4/4/3 rather than 5/5/1, so no group is a lone word).
 */
export function groupsOf(pack: Pack, cfg: LearningConfig): Word[][] {
  const n = pack.words.length
  const count = Math.max(1, Math.ceil(n / cfg.groupSize))
  const out: Word[][] = []
  let start = 0
  for (let g = 0; g < count; g++) {
    const size = Math.floor(n / count) + (g < n % count ? 1 : 0)
    out.push(pack.words.slice(start, start + size))
    start += size
  }
  return out
}

/** Words learned as a whole (sight words, or a single block like "a") skip S2–S4. */
export function learnedWhole(word: Word): boolean {
  return word.isSightWord || word.phonics.length < 2
}

/** Number of S3 rounds for a word: round r blanks r blocks and needs at least r+1 blocks. */
export function blankRoundsFor(word: Word, cfg: LearningConfig): number {
  const n = word.phonics.length
  if (learnedWhole(word)) return 0
  return Math.max(0, Math.min(cfg.blankRounds, n - 1))
}

/** Confusable pairs whose both words are available in this pack (S6). */
export function confusablePairs(pack: Pack): [Word, Word][] {
  const ids = new Set(pack.words.map((w) => w.id))
  const seen = new Set<string>()
  const pairs: [Word, Word][] = []
  for (const w of pack.words)
    for (const cid of w.confusableWordIds) {
      // TODO(Phase B): confusables from earlier units need those packs loaded too.
      if (!ids.has(cid)) continue
      const key = [w.id, cid].sort().join('|')
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push([w, pack.words.find((x) => x.id === cid)!])
    }
  return pairs
}

export function buildPlan(pack: Pack, cfg: LearningConfig): Step[] {
  const steps: Step[] = []
  const groups = groupsOf(pack, cfg)
  groups.forEach((group, g) => {
    // Part 1: word by word
    for (const w of group) {
      steps.push({ k: 'S1', w: w.id, g })
      if (!learnedWhole(w)) steps.push({ k: 'S2', w: w.id, g })
    }
    // Part 2: stage by stage, so the same word's stages are spaced apart
    const maxRounds = Math.max(0, ...group.map((w) => blankRoundsFor(w, cfg)))
    for (let round = 1; round <= maxRounds; round++)
      for (const w of group) if (blankRoundsFor(w, cfg) >= round) steps.push({ k: 'S3', w: w.id, g, round })
    for (const w of group) if (!learnedWhole(w)) steps.push({ k: 'S4', w: w.id, g })
    for (const w of group) steps.push({ k: 'S5', w: w.id, g })
    steps.push({ k: 'GQ', g })
    const nextUp = g + 1 < groups.length ? `休息一下，接下来学第 ${g + 2} 组新词` : '接下来把整个单元的词再练一练'
    steps.push({ k: 'BREAK', title: `第 ${g + 1} 组完成！`, sub: nextUp })
  })
  // Part 3: whole unit
  if (confusablePairs(pack).length > 0) steps.push({ k: 'S6' })
  steps.push({ k: 'UQ' })
  // Texts
  pack.texts.forEach((t, ti) => {
    steps.push({ k: 'BREAK', title: ti === 0 ? '单词都学完啦！' : `第 ${ti} 篇课文学完啦！`, sub: `接下来读课文：${t.title}` })
    steps.push({ k: 'T1', t: t.id })
    if (t.sentences.some((s) => s.isKeySentence && s.keyExplanation)) steps.push({ k: 'T2', t: t.id })
    steps.push({ k: 'T3', t: t.id })
    steps.push({ k: 'T4', t: t.id })
  })
  steps.push({ k: 'DONE' })
  return steps
}

/** Repeat the shuffled pair order with the other target, never back-to-back across passes. */
export function discriminationRounds(pack: Pack) {
  const rand = mulberry32(hashString(pack.unit.id + 'S6'))
  const pairs = shuffle(confusablePairs(pack), rand).map(([a, b]) => rand() < .5 ? [a, b] : [b, a])
  return [0, 1].flatMap(pass => pairs.map(pair => {
    const [a, b] = rand() < .5 ? pair : [pair[1], pair[0]]
    return { a, b, target: pair[pass], id: JSON.stringify([pair[0].id, pair[1].id, pass]) }
  }))
}
