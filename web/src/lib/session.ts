import { create } from 'zustand'
import { api, ApiFailure, call, setUnauthorizedHandler, type Schemas } from './api'
import { configureAttempts, enqueueAttempt, flushAttempts, onWordStates, setAttemptOwner, startAttemptSync } from './attempts'
import { clearContentCache } from './content'
import { uuid } from './rng'
import type { Attempt, ErrorStats, LearningConfig } from './types'

/**
 * Student session: identity (GET /auth/me), home data + learning parameters (GET /me/home),
 * attempt recording (IndexedDB queue → POST /me/attempts:batch) and progress
 * (PUT /me/units/{id}/progress). Mastery state is never computed here (spec 6.4):
 * the client only records raw attempts and shows what the server returns.
 */

export type CurrentUser = Schemas['CurrentUser']
export type StudentHome = Schemas['StudentHome']
export type UnitProgress = Schemas['UnitProgress']

/** Used until /me/home arrives (and by unit tests). Real values always come from the server. */
export const DEFAULT_CONFIG: LearningConfig = {
  groupSize: 5,
  blankRounds: 2,
  personalBlankThreshold: 0.3,
  personalBlankMinAttempts: 5,
  assembleExtraBlocks: 1,
  relearnStages: ['S2', 'S3', 'S5'],
  attemptsFlushCount: 20,
}
/** @deprecated kept for tests */
export const MOCK_CONFIG = DEFAULT_CONFIG

/** Device storage is shared by every child who uses the tablet: scope per-child data to the student. */
const mineKey = (k: string) => `${k}.${useSession.getState().student?.id ?? 'anon'}`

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
    /* storage unavailable */
  }
}

function toErrorStats(s: Schemas['PersonalErrorStats'] | undefined): ErrorStats {
  const out: ErrorStats = { byGrapheme: {}, byType: {} }
  for (const g of s?.byGrapheme ?? []) out.byGrapheme[g.grapheme.toLowerCase()] = { attempts: g.attempts, errors: g.errors }
  for (const t of s?.byBlockType ?? []) out.byType[t.type] = { attempts: t.attempts, errors: t.errors }
  return out
}

type AuthStatus = 'unknown' | 'anon' | 'student'

interface SessionState {
  status: AuthStatus
  student: CurrentUser | null
  home: StudentHome | null
  config: LearningConfig
  errorStats: ErrorStats
  /** latest server word states seen (wordId → state) */
  wordStates: Record<string, Schemas['WordState']>
  restore: () => Promise<void>
  login: (studentNumber: string, password: string) => Promise<void>
  logout: () => Promise<void>
  loadHome: () => Promise<StudentHome | null>
  record: (a: Omit<Attempt, 'id' | 'clientTs'>) => void
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'unknown',
  student: null,
  home: null,
  config: DEFAULT_CONFIG,
  errorStats: { byGrapheme: {}, byType: {} },
  wordStates: {},

  restore: async () => {
    try {
      const me = await call(api.GET('/auth/me'))
      if (me.user.userType !== 'student') {
        set({ status: 'anon', student: null })
        return
      }
      setAttemptOwner(me.user.id)
      set({ status: 'student', student: me.user })
      startAttemptSync()
      void get().loadHome()
    } catch (e) {
      // offline with a previous session: keep learning from cache (spec 10.12)
      const cached = readJSON<CurrentUser | null>('vb.student', null)
      if (e instanceof ApiFailure && e.status === 0 && cached) {
        setAttemptOwner(cached.id)
        set({ status: 'student', student: cached })
        startAttemptSync()
        void get().loadHome() // falls back to the cached home
      } else set({ status: 'anon', student: null })
    }
  },

  login: async (studentNumber, password) => {
    const s = await call(api.POST('/auth/student/login', { body: { studentNumber, password } }))
    writeJSON('vb.student', s.user)
    setAttemptOwner(s.user.id)
    set({ status: 'student', student: s.user })
    startAttemptSync()
    await get().loadHome()
  },

  logout: async () => {
    await flushAttempts()
    try {
      await call(api.POST('/auth/logout'))
    } catch {
      /* already logged out */
    }
    try {
      localStorage.removeItem('vb.student')
      localStorage.removeItem('vb.home')
    } catch {
      /* ignore */
    }
    clearContentCache()
    setAttemptOwner(null)
    set({ status: 'anon', student: null, home: null })
  },

  loadHome: async () => {
    try {
      const home = await call(api.GET('/me/home'))
      writeJSON('vb.home', home)
      applyHome(home)
      return home
    } catch (e) {
      const cached = readJSON<StudentHome | null>('vb.home', null)
      if (e instanceof ApiFailure && e.status === 0 && cached) {
        applyHome(cached) // offline: last known home (spec 10.12)
        return cached
      }
      return null
    }
  },

  record: (a) => {
    const full = { ...a, id: uuid(), clientTs: new Date().toISOString() } as Attempt
    void enqueueAttempt(full)
  },
}))

function applyHome(home: StudentHome) {
  const lc = home.learningConfig
  configureAttempts({ flushCount: lc.attemptsFlushCount, batchMax: lc.attemptsBatchMax })
  useSession.setState({
    home,
    config: {
      groupSize: lc.groupSize,
      blankRounds: lc.blankRounds,
      personalBlankThreshold: lc.personalBlankThreshold,
      personalBlankMinAttempts: lc.personalBlankMinAttempts,
      assembleExtraBlocks: lc.assembleExtraBlocks,
      relearnStages: lc.relearnStages.filter((x): x is 'S2' | 'S3' | 'S5' => x === 'S2' || x === 'S3' || x === 'S5'),
      attemptsFlushCount: lc.attemptsFlushCount,
    },
    errorStats: toErrorStats(lc.errorStats),
  })
}

onWordStates((states) => {
  const next = { ...useSession.getState().wordStates }
  for (const s of states) next[s.wordId] = s
  useSession.setState({ wordStates: next })
})

setUnauthorizedHandler(() => {
  if (useSession.getState().status === 'student') useSession.setState({ status: 'anon', student: null })
})

// ---------------------------------------------------------------- progress (resume)

export interface SavedProgress {
  stepIndex: number
  updatedAt: string
}

const lastSave = new Map<string, number>()

/**
 * Unit position: written locally first (instant, works offline) and to the server; on load the
 * newer of the two wins, so switching devices resumes too.
 */
export const progressStore = {
  load: (unitId: string): SavedProgress | null => {
    const local = readJSON<SavedProgress | null>(mineKey(`vb.progress.${unitId}`), null)
    const srv = useSession.getState().home?.units.find((u) => u.unitId === unitId)
    const pos = srv?.position as { stepIndex?: number; updatedAt?: string } | null | undefined
    const remote = pos && typeof pos.stepIndex === 'number' ? { stepIndex: pos.stepIndex, updatedAt: pos.updatedAt ?? '' } : null
    if (local && remote) return local.updatedAt >= remote.updatedAt ? local : remote
    return local ?? remote
  },
  save: (unitId: string, stepIndex: number, opts: { completed?: boolean } = {}) => {
    const updatedAt = new Date().toISOString()
    writeJSON(mineKey(`vb.progress.${unitId}`), { stepIndex, updatedAt })
    const now = Date.now()
    const prev = lastSave.get(unitId) ?? now
    lastSave.set(unitId, now)
    // time actually spent on this screen; long idle gaps (tab left open) count at most 5 min
    const delta = Math.min(now - prev, 5 * 60_000)
    return call(
      api.PUT('/me/units/{unitId}/progress', {
        params: { path: { unitId } },
        body: { clientTs: updatedAt, position: { stepIndex, updatedAt }, timeSpentDeltaMs: delta, completed: !!opts.completed },
      }),
    ).catch(() => undefined) // offline: the local copy is enough to resume
  },
  clear: (unitId: string) => {
    try {
      localStorage.removeItem(mineKey(`vb.progress.${unitId}`))
    } catch {
      /* ignore */
    }
  },
}

// ---------------------------------------------------------------- collection (spec 9.5)

/**
 * Stickers = completed units; special-word characters = exception words mastered once.
 * Derived from server data where possible; the local list makes a fresh unlock show instantly.
 */
export const collectionStore = {
  load: () => readJSON<{ stickers: string[]; exceptionWords: string[] }>(mineKey('vb.collected'), { stickers: [], exceptionWords: [] }),
  add: (kind: 'stickers' | 'exceptionWords', id: string) => {
    const c = collectionStore.load()
    if (!c[kind].includes(id)) c[kind].push(id)
    writeJSON(mineKey('vb.collected'), c)
  },
}
