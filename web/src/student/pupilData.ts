import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiFailure, call, type Schemas } from '../lib/api'
import { onOutboxDelivered } from '../lib/outbox'
import { useSession } from '../lib/session'

export type TaskBoard = Schemas['TaskBoard']
export type LearningTask = Schemas['LearningTask']
export type TaskRanking = Schemas['TaskRanking']
export type WeeklyRanking = Schemas['WeeklyRanking']
export type DictationItem = Schemas['Dictation']
export type PupilHomeBundle = Schemas['PupilHomeBundle']

/**
 * Discriminated load state so "loading", "failed", and "ready (possibly empty)"
 * are distinct types and no caller can treat a failed or in-flight request as an empty list.
 */
export type LoadResult<T> =
  | { status: 'loading'; data: T | null }
  | { status: 'ready'; data: T }
  | { status: 'error'; data: T | null }

export interface KeyedRanking {
  taskId: string
  unitId: string
  data: TaskRanking
}

function readCached<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeCached(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val))
  } catch {
    /* ignore */
  }
}

/**
 * Unified pupil home data hook (Piece D: Codex 8 & 10):
 * - Single consolidated GET /me/pupil-home round-trip (home + garden + tasks + dictations + keyed ranking),
 *   falling back cleanly to /me/tasks + /me/dictations if the bundle route is unavailable (e.g. legacy mocks).
 * - Single in-flight guard: background polling / focus / online NEVER starts a new round while one is running.
 * - Slower answer still used: accepts any response with seq > appliedSeq (never starves slow connections).
 * - Ranking is strictly keyed by (taskId, unitId) and refreshed on every poll round.
 */
export function usePupilHomeData(studentId: string | undefined) {
  const tasksCacheKey = studentId ? `vb.tasks.${studentId}` : null
  const [tasksState, setTasksState] = useState<LoadResult<TaskBoard>>(() => ({
    status: 'loading',
    data: tasksCacheKey ? readCached<TaskBoard>(tasksCacheKey) : null,
  }))
  const [dictState, setDictState] = useState<LoadResult<DictationItem[]>>({
    status: 'loading',
    data: null,
  })
  const [bundleRanking, setBundleRanking] = useState<KeyedRanking | null>(null)
  const [weeklyRanking, setWeeklyRanking] = useState<WeeklyRanking | null>(null)
  const [usedSplitFallback, setUsedSplitFallback] = useState(false)
  const [pollTick, setPollTick] = useState(0)

  const inFlightRef = useRef(false)
  const reqSeqRef = useRef(0)
  const tasksAppliedSeqRef = useRef(0)
  const dictAppliedSeqRef = useRef(0)
  const activeStudentRef = useRef<string | undefined>(studentId)

  // Reset pupil-scoped home state immediately whenever the signed-in pupil changes.
  useEffect(() => {
    if (activeStudentRef.current === studentId) return
    activeStudentRef.current = studentId
    inFlightRef.current = false
    reqSeqRef.current++
    tasksAppliedSeqRef.current = reqSeqRef.current
    dictAppliedSeqRef.current = reqSeqRef.current
    setTasksState({ status: 'loading', data: tasksCacheKey ? readCached<TaskBoard>(tasksCacheKey) : null })
    setDictState({ status: 'loading', data: null })
    setBundleRanking(null)
    setWeeklyRanking(null)
    setUsedSplitFallback(false)
  }, [studentId, tasksCacheKey])

  const refresh = useCallback(
    async (opts: { force?: boolean } = {}) => {
      if (!studentId) return
      // Codex 10: do not start a new background polling round while one is already running
      if (inFlightRef.current && !opts.force) return

      const forStudent = studentId
      inFlightRef.current = true
      const seq = ++reqSeqRef.current
      setTasksState((prev) => ({ status: 'loading', data: prev.data }))
      setDictState((prev) => ({ status: 'loading', data: prev.data }))

      try {
        // Primary: 1 consolidated request instead of 4–5!
        const bundle = await call(api.GET('/me/pupil-home'))
        if (activeStudentRef.current !== forStudent) return
        if (bundle && typeof bundle === 'object' && 'tasks' in bundle && 'dictations' in bundle && 'home' in bundle && 'garden' in bundle) {
          if (seq > tasksAppliedSeqRef.current) {
            tasksAppliedSeqRef.current = seq
            if (tasksCacheKey) writeCached(tasksCacheKey, bundle.tasks)
            setTasksState({ status: 'ready', data: bundle.tasks })
          }
          if (seq > dictAppliedSeqRef.current) {
            dictAppliedSeqRef.current = seq
            setDictState({ status: 'ready', data: bundle.dictations ?? [] })
          }
          useSession.getState().applyBundle(bundle.home, bundle.garden)
          setWeeklyRanking(bundle.weeklyRanking ?? null)
          if (bundle.rankingTaskId && bundle.rankingUnitId && bundle.ranking) {
            setBundleRanking({
              taskId: bundle.rankingTaskId,
              unitId: bundle.rankingUnitId,
              data: bundle.ranking,
            })
          } else {
            setBundleRanking(null)
          }
          setPollTick((n) => n + 1)
          return
        }
        // Unexpected shape (e.g. a unit test mock returning `{ items: [] }`): fall back cleanly
        throw new ApiFailure(404, { code: 'not_found', message: '' })
      } catch (err) {
        if (activeStudentRef.current !== forStudent) return
        // Only fall back to split endpoints when /me/pupil-home is absent (404 / test mocks);
        // real network or 5xx errors stay discriminated error states!
        const useSplitFallback = err instanceof ApiFailure && err.status === 404
        if (!useSplitFallback) {
          if (seq > tasksAppliedSeqRef.current) {
            setTasksState((prev) => ({ status: 'error', data: prev.data }))
          }
          if (seq > dictAppliedSeqRef.current) {
            setDictState((prev) => ({ status: 'error', data: prev.data }))
          }
          return
        }
        setUsedSplitFallback(true)

        const tasksP = call(api.GET('/me/tasks')).then(
          (data) => {
            if (activeStudentRef.current !== forStudent || seq <= tasksAppliedSeqRef.current) return
            tasksAppliedSeqRef.current = seq
            if (tasksCacheKey) writeCached(tasksCacheKey, data)
            setTasksState({ status: 'ready', data })
          },
          () => {
            if (activeStudentRef.current !== forStudent || seq <= tasksAppliedSeqRef.current) return
            setTasksState((prev) => ({ status: 'error', data: prev.data }))
          },
        )

        const dictP = call(api.GET('/me/dictations')).then(
          (res) => {
            if (activeStudentRef.current !== forStudent || seq <= dictAppliedSeqRef.current) return
            dictAppliedSeqRef.current = seq
            setDictState({ status: 'ready', data: res.items ?? [] })
          },
          () => {
            if (activeStudentRef.current !== forStudent || seq <= dictAppliedSeqRef.current) return
            setDictState((prev) => ({ status: 'error', data: prev.data }))
          },
        )

        await Promise.all([tasksP, dictP])
        if (activeStudentRef.current === forStudent) setPollTick((n) => n + 1)
      } finally {
        if (activeStudentRef.current === forStudent) inFlightRef.current = false
      }
    },
    [studentId, tasksCacheKey],
  )

  useEffect(() => {
    void refresh({ force: true })
    const onResume = () => {
      if (document.hidden || !navigator.onLine) return
      void refresh()
    }
    const offDelivered = onOutboxDelivered((sid) => {
      if (sid === studentId) void refresh({ force: true })
    })
    const timer = window.setInterval(onResume, 30_000)
    window.addEventListener('focus', onResume)
    window.addEventListener('online', onResume)
    return () => {
      offDelivered()
      window.clearInterval(timer)
      window.removeEventListener('focus', onResume)
      window.removeEventListener('online', onResume)
    }
  }, [refresh, studentId])

  const allReady = tasksState.status === 'ready' && dictState.status === 'ready'
  const anyLoading = tasksState.status === 'loading' || dictState.status === 'loading'
  const anyError = tasksState.status === 'error' || dictState.status === 'error'

  return {
    tasksState,
    dictState,
    bundleRanking,
    weeklyRanking,
    usedSplitFallback,
    pollTick,
    allReady,
    anyLoading,
    anyError,
    refresh: () => refresh({ force: true }),
  }
}

/**
 * Keyed unit ranking hook (Codex 8):
 * - Immediately returns null whenever (taskId, unitId) changes so old Task A names
 *   can NEVER render under Task B's heading while Task B's ranking is in flight.
 * - Uses atomic bundleRanking from the single GET /me/pupil-home request; only fetches
 *   the standalone ranking route when running against legacy 404 fallback mocks (`allowSeparateFetch=true`).
 */
export function useUnitRanking(
  taskId: string | null,
  unitId: string | null,
  bundleRanking: KeyedRanking | null = null,
  pollTick = 0,
  allowSeparateFetch = false,
): TaskRanking | null {
  const [fetched, setFetched] = useState<KeyedRanking | null>(null)
  const bundleMatches =
    !!taskId &&
    !!unitId &&
    !!bundleRanking &&
    bundleRanking.taskId === taskId &&
    bundleRanking.unitId === unitId

  useEffect(() => {
    if (!taskId || !unitId || bundleMatches || !allowSeparateFetch) return
    let live = true
    void call(
      api.GET('/me/tasks/{id}/units/{unitId}/ranking', {
        params: { path: { id: taskId, unitId } },
      }),
    )
      .then((res) => {
        if (live) setFetched({ taskId, unitId, data: res })
      })
      .catch(() => {
        if (live) setFetched((prev) => (prev?.taskId === taskId && prev?.unitId === unitId ? null : prev))
      })
    return () => {
      live = false
    }
  }, [taskId, unitId, bundleMatches, allowSeparateFetch, pollTick])

  if (!taskId || !unitId) return null
  if (bundleMatches) return bundleRanking.data
  if (allowSeparateFetch && fetched && fetched.taskId === taskId && fetched.unitId === unitId) return fetched.data
  return null
}

/**
 * Start or resume a unit dictation paper (works for both teacher task and self-study selfCheck).
 * Returns the first unsubmitted paper ID (or first paper ID if all submitted).
 */
export async function startOrResumeUnitDictation(unitId: string): Promise<DictationItem | null> {
  const res = await call(api.POST('/me/dictations/start', { body: { unitId } }))
  const items = res.items ?? []
  return items.find((d) => d.status === 'assigned') ?? items[0] ?? null
}
