import { onWordStates } from './wordUpdates'
import { savePosition } from './outbox'
import { create } from 'zustand'
import {
  api,
  ApiFailure,
  broadcastAccountChange,
  call,
  clearPendingLogout,
  flushPendingLogout,
  hasPendingLogout,
  markPendingLogout,
  setExpectedAccount,
  setUnauthorizedHandler,
  type Schemas,
} from './api'
import { configureAttempts, enqueueAttempt, setAttemptOwner, startAttemptSync } from './attempts'
import { clearContentCache } from './content'
import { flushPendingReadings } from './readings'
import { uuid } from './rng'
import type { Garden, SproutKind } from './sprout'
import { isRecoveredToday, markRecoveredToday } from './watering'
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
const mineKey = (k: string): string => `${k}.${useSession.getState().student?.id ?? 'anon'}`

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
  homeError: boolean
  garden: Garden | null
  gardenLoaded: boolean
  gardenError: boolean
  config: LearningConfig
  errorStats: ErrorStats
  /** latest server word states seen (wordId → state) */
  wordStates: Record<string, Schemas['WordState']>
  restore: () => Promise<void>
  login: (studentNumber: string, password: string) => Promise<void>
  logout: () => Promise<void>
  loadHome: () => Promise<StudentHome | null>
  loadGarden: () => Promise<Garden | null>
  applyBundle: (home: StudentHome, garden: Garden) => void
  chooseSprout: (kind: SproutKind, replace?: boolean) => Promise<Garden | null>
  markGardenWell: () => void
  record: (a: Omit<Attempt, 'id' | 'clientTs'>) => void
}

const emptyProgress = {
  home: null,
  homeError: false,
  garden: null as Garden | null,
  gardenLoaded: false,
  gardenError: false,
  config: DEFAULT_CONFIG,
  errorStats: { byGrapheme: {}, byType: {} },
  wordStates: {},
}

let sessionVersion = 0
let homeRequest = 0
let gardenRequest = 0

function enterStudent(student: CurrentUser, broadcast = false) {
  sessionVersion++
  writeJSON('vb.student', student)
  clearContentCache(student.id)
  setAttemptOwner(student.id)
  setExpectedAccount(`student:${student.id}`)
  if (broadcast) broadcastAccountChange(`student:${student.id}`)
  useSession.setState({ ...emptyProgress, status: 'student', student })
  startAttemptSync()
  void flushPendingReadings()
}

/** Expiry and a switch to a teacher session must invalidate the same state as logout. */
export function forgetStudent(broadcast = false) {
  sessionVersion++
  try {
    localStorage.removeItem('vb.student')
    localStorage.removeItem('vb.home')
  } catch {
    /* storage unavailable */
  }
  clearContentCache()
  setAttemptOwner(null)
  if (useSession.getState().student) setExpectedAccount(null)
  if (broadcast) broadcastAccountChange(null)
  lastSave.clear()
  useSession.setState({ ...emptyProgress, status: 'anon', student: null })
}

export const useSession = create<SessionState>((set, get) => ({
  ...emptyProgress,
  status: 'unknown',
  student: null,

  restore: async () => {
    const version = ++sessionVersion
    // Codex 1: if the previous child logged out offline, NEVER restore their lingering cookie!
    if (hasPendingLogout()) {
      forgetStudent(false)
      void flushPendingLogout()
      return
    }
    try {
      const me = await call(api.GET('/auth/me'))
      if (version !== sessionVersion) return
      if (me.user.userType !== 'student') return forgetStudent()
      enterStudent(me.user)
    } catch (e) {
      if (version !== sessionVersion) return
      const cached = readJSON<CurrentUser | null>('vb.student', null)
      if (!(e instanceof ApiFailure && e.status === 0 && cached)) return forgetStudent()
      enterStudent(cached)
    }
    void get().loadHome()
    void get().loadGarden()
  },

  login: async (studentNumber, password) => {
    const s = await call(api.POST('/auth/student/login', { body: { studentNumber, password } }))
    clearPendingLogout()
    enterStudent(s.user, true)
    await Promise.all([get().loadHome(), get().loadGarden()])
  },

  logout: async () => {
    // Codex 1: mark device logged out BEFORE network request so offline logout stays ended on reload!
    markPendingLogout()
    forgetStudent(true)
    void flushPendingLogout()
  },

  loadHome: async () => {
    const student = get().student
    if (!student) return null
    const request = ++homeRequest
    const current = () => request === homeRequest && student === get().student
    const key = mineKey('vb.home')
    try {
      const home = await call(api.GET('/me/home'))
      if (!current()) return null
      writeJSON(key, home)
      applyHome(home)
      return home
    } catch (e) {
      if (!current()) return null
      const cached = readJSON<StudentHome | null>(key, null)
      if (e instanceof ApiFailure && e.status === 0 && cached) {
        applyHome(cached)
        return cached
      }
      set({ homeError: true })
      return null
    }
  },

  loadGarden: async () => {
    const student = get().student
    if (!student) return null
    const request = ++gardenRequest
    const current = () => request === gardenRequest && student === get().student
    const key = mineKey('vb.garden')
    try {
      const rawGarden = await call(api.GET('/me/garden'))
      if (!current()) return null
      const garden: Garden = isRecoveredToday(student.id)
        ? { ...rawGarden, mood: 'well', drooping: false }
        : rawGarden
      writeJSON(key, garden)
      set({ garden, gardenLoaded: true, gardenError: false })
      return garden
    } catch (e) {
      if (!current()) return null
      const cached = readJSON<Garden | null>(key, null)
      if (e instanceof ApiFailure && e.status === 0 && cached) {
        const garden: Garden = isRecoveredToday(student.id)
          ? { ...cached, mood: 'well', drooping: false }
          : cached
        set({ garden, gardenLoaded: true, gardenError: false })
        return garden
      }
      set({ gardenLoaded: true, gardenError: true })
      return null
    }
  },

  applyBundle: (home, rawGarden) => {
    const student = get().student
    if (!student) return
    const garden: Garden = isRecoveredToday(student.id)
      ? { ...rawGarden, mood: 'well', drooping: false }
      : rawGarden
    writeJSON(mineKey('vb.home'), home)
    writeJSON(mineKey('vb.garden'), garden)
    applyHome(home)
    set({ garden, gardenLoaded: true, gardenError: false })
  },

  chooseSprout: async (sproutKind, replace = false) => {
    const student = get().student
    if (!student) return null
    await call(api.PUT('/me/sprout', { body: { sproutKind, ...(replace ? { replace: true } : {}) } }))
    const prev = get().garden
    if (prev) {
      const next = { ...prev, sproutKind }
      writeJSON(mineKey('vb.garden'), next)
      set({ garden: next, gardenLoaded: true, gardenError: false })
    }
    return (await get().loadGarden()) ?? get().garden
  },

  markGardenWell: () => {
    const student = get().student
    markRecoveredToday(student?.id)
    const prev = get().garden
    if (!prev) return
    if (prev.mood === 'well' && !prev.drooping) return
    const next: Garden = { ...prev, mood: 'well', drooping: false }
    writeJSON(mineKey('vb.garden'), next)
    set({ garden: next })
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
    homeError: false,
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
  if (useSession.getState().status === 'student') forgetStudent()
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
  load: (unitId: string, taskId?: string | null, taskPosition?: unknown): SavedProgress | null => {
    const local = readJSON<SavedProgress | null>(mineKey(`vb.progress.${unitId}${taskId ? "." + taskId : ""}`), null)
    const srv = useSession.getState().home?.units.find((u) => u.unitId === unitId)
    const pos = (taskId ? taskPosition : srv?.position) as { stepIndex?: number; updatedAt?: string } | null | undefined
    const remote = pos && typeof pos.stepIndex === 'number' ? { stepIndex: pos.stepIndex, updatedAt: pos.updatedAt ?? '' } : null
    if (local && remote) {
      const serverTime = Date.parse(remote.updatedAt)
      const localTime = Date.parse(local.updatedAt)
      return Number.isFinite(serverTime) && (!Number.isFinite(localTime) || serverTime > localTime) ? remote : local
    }
    return local ?? remote
  },
  save: (unitId: string, stepIndex: number, opts: { completed?: boolean; taskId?: string | null } = {}) => {
    const { taskId } = opts
    const sid = useSession.getState().student?.id
    if (!sid) return Promise.resolve(undefined)
    const updatedAt = new Date().toISOString()
    writeJSON(mineKey(`vb.progress.${unitId}${taskId ? "." + taskId : ""}`), { stepIndex, updatedAt })
    const now = Date.now()
    const key = mineKey(unitId + (taskId ?? ""))
    const prev = lastSave.get(key) ?? now
    lastSave.set(key, now)
    // time actually spent on this screen; long idle gaps (tab left open) count at most 5 min
    const delta = Math.max(0, Math.min(now - prev, 5 * 60_000))
    return savePosition(sid, unitId, {
      clientTs: updatedAt, taskId: taskId ?? undefined, position: { stepIndex, updatedAt },
      timeSpentDeltaMs: delta, completed: !!opts.completed,
    }).then(result => result.progress)
  },
  clear: (unitId: string, taskId?: string | null) => {
    try {
      localStorage.removeItem(mineKey(`vb.progress.${unitId}${taskId ? "." + taskId : ""}`))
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
