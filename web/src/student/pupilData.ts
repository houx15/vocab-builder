import { useCallback, useEffect, useRef, useState } from 'react'
import { api, call, type Schemas } from '../lib/api'
import { useSession } from '../lib/session'

export type TaskBoard = Schemas['TaskBoard']
export type LearningTask = Schemas['LearningTask']
export type TaskRanking = Schemas['TaskRanking']
export type DictationItem = Schemas['Dictation']

/**
 * Discriminated load state so "loading", "failed", and "ready (possibly empty)"
 * are distinct types and no caller can treat a failed or in-flight request as an empty list.
 */
export type LoadResult<T> =
  | { status: 'loading'; data: T | null }
  | { status: 'ready'; data: T }
  | { status: 'error'; data: T | null }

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
 * Unified pupil home data hook: fetches BOTH GET /me/tasks and GET /me/dictations together
 * on mount, every 30s, on focus, on online, and on manual refresh.
 * Exposes explicit discriminated status for each so empty states only appear when both succeeded.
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
  const reqSeq = useRef(0)

  const refresh = useCallback(async () => {
    if (!studentId) return
    const seq = ++reqSeq.current
    setTasksState((prev) => ({ status: 'loading', data: prev.data }))
    setDictState((prev) => ({ status: 'loading', data: prev.data }))

    const tasksP = call(api.GET('/me/tasks')).then(
      (data) => {
        if (reqSeq.current !== seq) return
        if (tasksCacheKey) writeCached(tasksCacheKey, data)
        setTasksState({ status: 'ready', data })
      },
      () => {
        if (reqSeq.current !== seq) return
        setTasksState((prev) => ({ status: 'error', data: prev.data }))
      },
    )

    const dictP = call(api.GET('/me/dictations')).then(
      (res) => {
        if (reqSeq.current !== seq) return
        setDictState({ status: 'ready', data: res.items ?? [] })
      },
      () => {
        if (reqSeq.current !== seq) return
        setDictState((prev) => ({ status: 'error', data: prev.data }))
      },
    )

    await Promise.all([tasksP, dictP])
  }, [studentId, tasksCacheKey])

  useEffect(() => {
    void refresh()
    const onResume = () => {
      if (document.hidden || !navigator.onLine) return
      void refresh()
      void useSession.getState().loadGarden()
      void useSession.getState().loadHome()
    }
    const timer = window.setInterval(onResume, 30_000)
    window.addEventListener('focus', onResume)
    window.addEventListener('online', onResume)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onResume)
      window.removeEventListener('online', onResume)
    }
  }, [refresh])

  const allReady = tasksState.status === 'ready' && dictState.status === 'ready'
  const anyLoading = tasksState.status === 'loading' || dictState.status === 'loading'
  const anyError = tasksState.status === 'error' || dictState.status === 'error'

  return {
    tasksState,
    dictState,
    allReady,
    anyLoading,
    anyError,
    refresh,
  }
}

export function useUnitRanking(taskId: string | null, unitId: string | null) {
  const [ranking, setRanking] = useState<TaskRanking | null>(null)

  useEffect(() => {
    if (!taskId || !unitId) {
      setRanking(null)
      return
    }
    let live = true
    void call(
      api.GET('/me/tasks/{id}/units/{unitId}/ranking', {
        params: { path: { id: taskId, unitId } },
      }),
    )
      .then((res) => {
        if (live) setRanking(res)
      })
      .catch(() => {
        if (live) setRanking(null)
      })
    return () => {
      live = false
    }
  }, [taskId, unitId])

  return ranking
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
