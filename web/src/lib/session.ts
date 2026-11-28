import { create } from 'zustand'
import { uuid } from './rng'
import type { Attempt, ErrorStats, LearningConfig } from './types'

/**
 * Prototype session store. In Phase B:
 *  - config + errorStats come from GET /me/home,
 *  - attempts go to IndexedDB and are flushed to POST /me/attempts:batch,
 *  - progress is PUT to /me/units/{unitId}/progress.
 * Mastery state is never computed here (spec 6.4) — only raw attempts are recorded.
 */

export const MOCK_CONFIG: LearningConfig = {
  groupSize: 5,
  blankRounds: 2,
  personalBlankThreshold: 0.3,
  personalBlankMinAttempts: 5,
  assembleExtraBlocks: 1,
  relearnStages: ['S2', 'S3', 'S5'],
  attemptsFlushCount: 20,
}

const LS = {
  attempts: 'vb.attempts',
  stats: 'vb.errorStats',
  progress: (unitId: string) => `vb.progress.${unitId}`,
  student: 'vb.student',
  collected: 'vb.collected',
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}
function writeJSON(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* storage unavailable — prototype ignores */
  }
}

export interface StudentInfo {
  displayName: string
  studentNumber: string
}

interface SessionState {
  student: StudentInfo | null
  config: LearningConfig
  errorStats: ErrorStats
  attemptCount: number
  login: (s: StudentInfo) => void
  logout: () => void
  record: (a: Omit<Attempt, 'id' | 'clientTs'>) => void
}

export const useSession = create<SessionState>((set, get) => ({
  student: readJSON<StudentInfo | null>(LS.student, null),
  config: MOCK_CONFIG,
  errorStats: readJSON<ErrorStats>(LS.stats, { byGrapheme: {}, byType: {} }),
  attemptCount: readJSON<Attempt[]>(LS.attempts, []).length,
  login: (s) => {
    writeJSON(LS.student, s)
    set({ student: s })
  },
  logout: () => {
    localStorage.removeItem(LS.student)
    set({ student: null })
  },
  record: (a) => {
    const full: Attempt = { ...a, id: uuid(), clientTs: new Date().toISOString() }
    const all = readJSON<Attempt[]>(LS.attempts, [])
    all.push(full)
    writeJSON(LS.attempts, all.slice(-2000))
    // Local stand-in for the server-side error stats used by personalised blanking.
    if (a.activity === 'S3_blank' || a.activity === 'S5_spell') {
      const stats = structuredClone(get().errorStats)
      const g = a.errorGrapheme?.toLowerCase()
      const bump = (rec: Record<string, { attempts: number; errors: number }>, k: string, err: boolean) => {
        rec[k] ??= { attempts: 0, errors: 0 }
        rec[k].attempts++
        if (err) rec[k].errors++
      }
      if (g) bump(stats.byGrapheme, g, !a.correct)
      writeJSON(LS.stats, stats)
      set({ errorStats: stats })
    }
    set({ attemptCount: all.length })
  },
}))

export interface SavedProgress {
  stepIndex: number
  inner?: unknown
  seed: number
  updatedAt: string
}

export const progressStore = {
  load: (unitId: string) => readJSON<SavedProgress | null>(LS.progress(unitId), null),
  save: (unitId: string, p: Omit<SavedProgress, 'updatedAt'>) =>
    writeJSON(LS.progress(unitId), { ...p, updatedAt: new Date().toISOString() }),
  clear: (unitId: string) => localStorage.removeItem(LS.progress(unitId)),
}

export const collectionStore = {
  load: () => readJSON<{ stickers: string[]; exceptionWords: string[] }>(LS.collected, { stickers: [], exceptionWords: [] }),
  add: (kind: 'stickers' | 'exceptionWords', id: string) => {
    const c = collectionStore.load()
    if (!c[kind].includes(id)) c[kind].push(id)
    writeJSON(LS.collected, c)
  },
}
