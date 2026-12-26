import type { AttemptContext } from '../lib/types'

/**
 * Dedicated attempt context for practising chosen / tricky words from 单词银行.
 * Kept in one place so chosen-word practice never shifts spaced-repetition review schedules
 * or ticks off today's review list.
 */
export const BANK_PRACTICE_CONTEXT = 'practice' satisfies AttemptContext

export type BankPracticePhase = 'quiz' | 'basket' | 'relearn' | 'done'

export interface BankPracticeQueue {
  studentId: string
  sessionId: string
  words: { unitId: string; wordId: string }[]
  title: string
  repeat: number
  cursor?: number
  missed?: number
  best?: number
  combo?: number
  basketWordIds?: string[]
  phase?: BankPracticePhase
  relearnCursor?: number
}

const LEGACY_KEY = 'vb.practice.bank'
const keyFor = (studentId: string) => `${LEGACY_KEY}.${studentId}`

function dropLegacyUnowned(): void {
  try {
    sessionStorage.removeItem(LEGACY_KEY)
  } catch {
    /* ignore */
  }
}

export function saveBankPracticeQueue(queue: BankPracticeQueue): void {
  if (!queue.studentId) return
  dropLegacyUnowned()
  try {
    sessionStorage.setItem(keyFor(queue.studentId), JSON.stringify(queue))
  } catch {
    /* ignore */
  }
}

export function loadBankPracticeQueue(studentId: string | null | undefined): BankPracticeQueue | null {
  dropLegacyUnowned()
  if (!studentId) return null
  const key = keyFor(studentId)
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<BankPracticeQueue>
    if (parsed.studentId !== studentId || !Array.isArray(parsed.words) || parsed.words.length === 0) {
      sessionStorage.removeItem(key)
      return null
    }
    const words = parsed.words.filter(
      (w): w is { unitId: string; wordId: string } =>
        typeof w?.unitId === 'string' && typeof w?.wordId === 'string',
    )
    if (words.length === 0) {
      sessionStorage.removeItem(key)
      return null
    }
    const validPhase: BankPracticePhase =
      parsed.phase === 'quiz' || parsed.phase === 'basket' || parsed.phase === 'relearn' || parsed.phase === 'done'
        ? parsed.phase
        : 'quiz'
    return {
      studentId,
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId ? parsed.sessionId : 'resume',
      words,
      title: typeof parsed.title === 'string' ? parsed.title : '错词练习',
      repeat: typeof parsed.repeat === 'number' && parsed.repeat >= 1 ? Math.min(2, Math.floor(parsed.repeat)) : 1,
      cursor: typeof parsed.cursor === 'number' && parsed.cursor >= 0 ? Math.floor(parsed.cursor) : 0,
      missed: typeof parsed.missed === 'number' && parsed.missed >= 0 ? Math.floor(parsed.missed) : 0,
      best: typeof parsed.best === 'number' && parsed.best >= 0 ? Math.floor(parsed.best) : 0,
      combo: typeof parsed.combo === 'number' && parsed.combo >= 0 ? Math.floor(parsed.combo) : 0,
      basketWordIds: Array.isArray(parsed.basketWordIds)
        ? parsed.basketWordIds.filter((id): id is string => typeof id === 'string')
        : [],
      phase: validPhase,
      relearnCursor:
        typeof parsed.relearnCursor === 'number' && parsed.relearnCursor >= 0 ? Math.floor(parsed.relearnCursor) : 0,
    }
  } catch {
    try {
      sessionStorage.removeItem(key)
    } catch {
      /* ignore */
    }
    return null
  }
}

export function clearBankPracticeQueue(studentId?: string | null): void {
  dropLegacyUnowned()
  try {
    if (studentId) {
      sessionStorage.removeItem(keyFor(studentId))
      return
    }
    for (const k of Object.keys(sessionStorage)) {
      if (k === LEGACY_KEY || k.startsWith(`${LEGACY_KEY}.`)) {
        sessionStorage.removeItem(k)
      }
    }
  } catch {
    /* ignore */
  }
}
