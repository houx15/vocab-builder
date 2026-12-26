import type { AttemptContext } from '../lib/types'
import { MC_TYPES, type MCType } from '../learn/stages/MCQuestion'

export const BANK_PRACTICE_CONTEXT = 'practice' satisfies AttemptContext
type Ref = { unitId: string; wordId: string }
type Start = { studentId: string; sessionId: string; words: Ref[]; title: string; repeat: number }
type Legacy = Start & {
  cursor?: number; missed?: number; combo?: number; best?: number; basketWordIds?: string[]
  phase?: 'quiz' | 'basket' | 'relearn' | 'done'; relearnCursor?: number
}
export type Question = Ref & {
  mc: MCType
  legacyAnswered?: boolean
  answer?: { correct: boolean; value: string; ms: number }
}
export type BasketWord = Ref & { stage: number; recorded?: boolean; done?: boolean }
export interface BankPracticeQueue extends Start {
  questions: Question[]
  basket: BasketWord[]
  learning: boolean
  withdrawn: boolean
  updated: number
  missed: number
  combo: number
  best: number
}

export const complete = (q: BankPracticeQueue) =>
  q.questions.every(x => x.answer || x.legacyAnswered) && q.basket.every(x => x.done)

const prefix = 'vb.practice.bank.'
const ttl = 7 * 86400000
const volatile = new Map<string, BankPracticeQueue>()
export const temporaryPractice = (id: string) => volatile.has(id)

// Older tabs only know the answered prefix and aggregate score. Preserve those
// totals without inventing an individual answer for a legacy question.
function draw(input: Legacy): BankPracticeQueue {
  const { studentId, sessionId, title, words, repeat, cursor = 0 } = input
  const questions = Array.from({ length: repeat === 2 ? 2 : 1 }, (_, pass) =>
    words.map((w, i) => ({ ...w, mc: MC_TYPES[(i + pass) % MC_TYPES.length] }))).flat()
  const basket = words.filter(w => input.basketWordIds?.includes(w.wordId))
    .map((w, i) => ({ ...w, stage: 0, done: i < (input.relearnCursor ?? 0) }))
  return { studentId, sessionId, title, words, repeat, basket, learning: input.phase === 'relearn',
    questions: questions.map((q, i) => i < cursor ? { ...q, legacyAnswered: true } : q),
    withdrawn: false, updated: Date.now(), missed: input.missed ?? 0, combo: input.combo ?? 0, best: input.best ?? 0 }
}

export function saveBankPracticeQueue(input: Legacy | BankPracticeQueue) {
  if (!input.studentId) return
  const q = 'questions' in input ? input : draw(input)
  q.updated = Math.max(Date.now(), q.updated + 1)
  try {
    localStorage.setItem(prefix + q.studentId, JSON.stringify(q))
    volatile.delete(q.studentId)
  } catch { volatile.set(q.studentId, q) }
  try { sessionStorage.removeItem(prefix + q.studentId) } catch { /* disabled */ }
}

export function loadBankPracticeQueue(id?: string | null): BankPracticeQueue | null {
  try { sessionStorage.removeItem('vb.practice.bank') } catch { /* disabled */ }
  const cutoff = Date.now() - ttl
  for (const [sid, q] of volatile) if (q.updated < cutoff) volatile.delete(sid)
  let found: BankPracticeQueue | null = null
  try {
    for (const key of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      let q: BankPracticeQueue | null
      try { q = JSON.parse(localStorage.getItem(key) ?? 'null') } catch { q = null }
      if (!q || key !== prefix + q.studentId || !(q.updated >= cutoff) ||
          !Array.isArray(q.questions) || !Array.isArray(q.basket)) {
        localStorage.removeItem(key)
      } else if (q.studentId === id) found = q
    }
  } catch { /* use memory */ }
  if (!id) return null
  if (volatile.has(id)) return volatile.get(id)!
  if (found) return found
  try {
    const old: Legacy = JSON.parse(sessionStorage.getItem(prefix + id) ?? 'null')
    if (old?.studentId === id && old.sessionId && old.words?.length) {
      const q = draw(old)
      saveBankPracticeQueue(q)
      return q
    }
  } catch { /* no readable legacy round */ }
  return null
}
