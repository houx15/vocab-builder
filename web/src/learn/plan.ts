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
  done: '完成',
}

export function groupsOf(pack: Pack, cfg: LearningConfig): Word[][] {
  const out: Word[][] = []
  for (let i = 0; i < pack.words.length; i += cfg.groupSize) out.push(pack.words.slice(i, i + cfg.groupSize))
  return out
}

/** Number of S3 rounds for a word: round r blanks r blocks and needs at least r+1 blocks. */
export function blankRoundsFor(word: Word, cfg: LearningConfig): number {
  const n = word.phonics.length
  if (n < 2) return 0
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
  groupsOf(pack, cfg).forEach((group, g) => {
    // Part 1: word by word
    for (const w of group) {
      steps.push({ k: 'S1', w: w.id, g })
      steps.push({ k: 'S2', w: w.id, g })
    }
    // Part 2: stage by stage, so the same word's stages are spaced apart
    const maxRounds = Math.max(0, ...group.map((w) => blankRoundsFor(w, cfg)))
    for (let round = 1; round <= maxRounds; round++)
      for (const w of group) if (blankRoundsFor(w, cfg) >= round) steps.push({ k: 'S3', w: w.id, g, round })
    for (const w of group) if (w.phonics.length >= 2) steps.push({ k: 'S4', w: w.id, g })
    for (const w of group) steps.push({ k: 'S5', w: w.id, g })
    steps.push({ k: 'GQ', g })
  })
  // Part 3: whole unit
  if (confusablePairs(pack).length > 0) steps.push({ k: 'S6' })
  steps.push({ k: 'UQ' })
  // Texts
  for (const t of pack.texts) {
    steps.push({ k: 'T1', t: t.id })
    if (t.sentences.some((s) => s.isKeySentence && s.keyExplanation)) steps.push({ k: 'T2', t: t.id })
    steps.push({ k: 'T3', t: t.id })
    steps.push({ k: 'T4', t: t.id })
  }
  steps.push({ k: 'DONE' })
  return steps
}
