import type { Word } from '../lib/content'
import type { ErrorStats, LearningConfig, StatCell } from '../lib/types'

function weak(cell: StatCell | undefined, cfg: LearningConfig): boolean {
  if (!cell || cell.attempts < cfg.personalBlankMinAttempts) return false
  return cell.errors / cell.attempts > cfg.personalBlankThreshold
}

/**
 * Which block indexes to blank (spec 4.4): defaultBlankOrder, with blocks whose grapheme
 * or block type the student often gets wrong moved to the front (stable order otherwise).
 */
export function chooseBlanks(word: Word, count: number, stats: ErrorStats, cfg: LearningConfig): number[] {
  const order = word.defaultBlankOrder.filter((i) => word.phonics[i].grapheme.trim().length > 0)
  const isWeak = (i: number) => {
    const b = word.phonics[i]
    return weak(stats.byGrapheme[b.grapheme.toLowerCase()], cfg) || weak(stats.byType[b.type], cfg)
  }
  const sorted = [...order.filter(isWeak), ...order.filter((i) => !isWeak(i))]
  return sorted.slice(0, Math.min(count, word.phonics.length - 1)).sort((a, b) => a - b)
}

/** Candidate graphemes for one blank: answer + up to 3 distractors from blockAlternatives. */
export function candidatesFor(word: Word, index: number, rand: () => number): string[] {
  const answer = word.phonics[index].grapheme
  const alts = (word.blockAlternatives[String(index)] ?? []).filter((a) => a !== answer).slice(0, 3)
  const list = [answer, ...alts]
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}
