import { api, ApiFailure, call } from './api'
import { uuid } from './rng'
import { useSession } from './session'

interface PendingReading {
  id: string
  unitId: string
  clientTs: string
}

const keyFor = (studentId: string) => `vb.readings.pending.${studentId}`

function loadQueue(studentId: string): PendingReading[] {
  try {
    const raw = localStorage.getItem(keyFor(studentId))
    return raw ? (JSON.parse(raw) as PendingReading[]) : []
  } catch {
    return []
  }
}

function saveQueue(studentId: string, items: PendingReading[]) {
  try {
    if (items.length === 0) localStorage.removeItem(keyFor(studentId))
    else localStorage.setItem(keyFor(studentId), JSON.stringify(items))
  } catch {
    /* ignore storage quota */
  }
}

let flushing: Promise<boolean> | null = null
let onlineWired = false

function ensureOnlineListener() {
  if (onlineWired || typeof window === 'undefined') return
  onlineWired = true
  window.addEventListener('online', () => {
    void flushPendingReadings()
  })
}

/**
 * Flush queued reading completions to POST /me/readings using their original id & clientTs.
 * Returns true if all pending readings are now synced.
 */
export async function flushPendingReadings(): Promise<boolean> {
  const studentId = useSession.getState().student?.id
  if (!studentId) return true
  if (flushing) return flushing
  ensureOnlineListener()

  flushing = (async () => {
    const queue = loadQueue(studentId)
    if (queue.length === 0) return true
    const remaining: PendingReading[] = []
    let syncedAny = false
    for (const item of queue) {
      if (useSession.getState().student?.id !== studentId) return false
      try {
        await call(api.POST('/me/readings', { body: item }))
        syncedAny = true
      } catch (e) {
        // 409 (already recorded) or 400/404 (invalid unit) -> drop; network/5xx -> keep for retry
        if (e instanceof ApiFailure && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
          syncedAny = true
        } else {
          remaining.push(item)
        }
      }
    }
    saveQueue(studentId, remaining)
    if (syncedAny && useSession.getState().student?.id === studentId) {
      void useSession.getState().loadGarden()
      void useSession.getState().loadHome()
    }
    return remaining.length === 0
  })().finally(() => {
    flushing = null
  })
  return flushing
}

/**
 * Record a completed unit reading with an idempotent UUID + clientTs.
 * Queued locally first so offline or interrupted network retries cleanly without losing credit.
 */
export async function recordReading(unitId: string): Promise<boolean> {
  const studentId = useSession.getState().student?.id
  if (!studentId) return false
  ensureOnlineListener()
  const entry: PendingReading = { id: uuid(), unitId, clientTs: new Date().toISOString() }
  const q = loadQueue(studentId)
  q.push(entry)
  saveQueue(studentId, q)
  return flushPendingReadings()
}
