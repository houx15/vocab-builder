import type { AttemptContext } from '../lib/types'

/**
 * Dedicated attempt context for practising chosen / tricky words from 单词银行.
 * Kept in one place so chosen-word practice never shifts spaced-repetition review schedules
 * or ticks off today's review list (until the server adds `practice` to OpenAPI, cast once here).
 */
export const BANK_PRACTICE_CONTEXT = 'practice' as unknown as AttemptContext

export interface BankPracticeQueue {
  words: { unitId: string; wordId: string }[]
  title: string
  repeat: number
}

const KEY = 'vb.practice.bank'

export function saveBankPracticeQueue(queue: BankPracticeQueue): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(queue))
  } catch {
    /* ignore */
  }
}

export function loadBankPracticeQueue(): BankPracticeQueue | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<BankPracticeQueue>
    if (!Array.isArray(parsed.words) || parsed.words.length === 0) return null
    return {
      words: parsed.words.filter(
        (w): w is { unitId: string; wordId: string } =>
          typeof w?.unitId === 'string' && typeof w?.wordId === 'string',
      ),
      title: typeof parsed.title === 'string' ? parsed.title : '常错词练习',
      repeat: typeof parsed.repeat === 'number' && parsed.repeat >= 1 ? Math.min(2, Math.floor(parsed.repeat)) : 1,
    }
  } catch {
    return null
  }
}

export function clearBankPracticeQueue(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}
