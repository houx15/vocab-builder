/**
 * 听写 score and grade (docs/dictation-design.md §3.4). Score = spelling only, exact, over the
 * number of words dictated; 中文 / 词性 never count. In the full build the server computes this
 * (bands from DICTATION_GRADE_BANDS) and the page only shows it; the rule is kept here for the
 * layout round and as the reference the server tests mirror.
 */

export interface GradeBand { minPct: number; letter: string; label: string }

/** Highest band first; the last band (minPct 0) is the "keep going" message, no failing letter. */
export const GRADE_BANDS: GradeBand[] = [
  { minPct: 100, letter: 'A+', label: '全对' },
  { minPct: 90, letter: 'A', label: '优秀' },
  { minPct: 75, letter: 'B', label: '良好' },
  { minPct: 60, letter: 'C', label: '合格' },
  { minPct: 0, letter: '', label: '继续加油' },
]

export interface DictationScore {
  correct: number
  total: number
  /** lines still waiting for the teacher (看不清) */
  pending: number
  /** null while any line is pending */
  grade: GradeBand | null
}

export function scoreDictation(spelling: Array<'correct' | 'wrong' | 'blank' | 'unclear'>, bands: GradeBand[] = GRADE_BANDS): DictationScore {
  const total = spelling.length
  const correct = spelling.filter((v) => v === 'correct').length
  const pending = spelling.filter((v) => v === 'unclear').length
  if (total === 0 || pending > 0) return { correct, total, pending, grade: null }
  // integer arithmetic so 18/20 is exactly 90%, not 89.999…
  const grade = bands.find((b) => correct * 100 >= b.minPct * total) ?? bands[bands.length - 1]
  return { correct, total, pending, grade }
}
