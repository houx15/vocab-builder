import { useCallback, useEffect, useState } from 'react'
import { api, call, type Schemas } from '../lib/api'
import { useSession } from '../lib/session'

export type TaskBoard = Schemas['TaskBoard']
export type LearningTask = Schemas['LearningTask']
export type TaskRanking = Schemas['TaskRanking']
export type DictationItem = Schemas['Dictation']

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

export function usePupilTasks(studentId: string | undefined) {
  const cacheKey = studentId ? `vb.tasks.${studentId}` : null
  const [board, setBoard] = useState<TaskBoard | null>(() => (cacheKey ? readCached<TaskBoard>(cacheKey) : null))
  const [loading, setLoading] = useState(!board)
  const [error, setError] = useState(false)

  const refresh = useCallback(async () => {
    if (!studentId) return
    setLoading(true)
    try {
      const data = await call(api.GET('/me/tasks'))
      if (cacheKey) writeCached(cacheKey, data)
      setBoard(data)
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [studentId, cacheKey])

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

  return { board, loading, error, refresh }
}

export function usePupilDictations(studentId: string | undefined) {
  const [items, setItems] = useState<DictationItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  const refresh = useCallback(async () => {
    if (!studentId) return
    setLoading(true)
    try {
      const res = await call(api.GET('/me/dictations'))
      setItems(res.items ?? [])
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [studentId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return { items, loading, error, refresh }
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
