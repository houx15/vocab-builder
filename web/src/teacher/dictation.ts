import { scoreDictation } from '../dictation/grade'
import type { Schemas } from '../lib/api'

export type Dictation = Schemas['Dictation']
export type Verdict = Schemas['DictationVerdict']
export type Mark = Partial<Verdict>

export const paceLabel = { slow: '慢', normal: '中', fast: '快' }

export function graded(mark: Mark): mark is Verdict {
  return !!(mark.spelling && mark.spelling !== 'unclear' && mark.meaning && mark.pos)
}

/** Fill only undecided fields. In particular, blank is a decision, not a missing value. */
export function completeMark(mark: Mark): Verdict {
  return {
    spelling: mark.spelling ?? 'correct',
    meaning: mark.meaning ?? 'correct',
    pos: mark.pos ?? 'correct',
  }
}

export function scoreText(verdicts: Verdict[]) {
  const { correct, total, pending, grade } = scoreDictation(verdicts.map((v) => v.spelling))
  return `拼写 ${correct} / ${total - pending} · ${grade ? [grade.letter, grade.label].filter(Boolean).join(' ') : '待评'}`
}
