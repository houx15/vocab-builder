import { openDB, type IDBPDatabase } from 'idb'
import { api, ApiFailure, call, type Schemas } from './api'
import type { Attempt } from './types'

/**
 * Attempt queue (spec 10.11 / 10.12): every attempt is written to IndexedDB first and
 * uploaded in batches — when ATTEMPTS_FLUSH_COUNT is reached, at the end of each stage,
 * when the page is hidden, when the network comes back, and periodically.
 * Each attempt has a client UUID, so re-sending after a crash or timeout is safe.
 */
type WordState = Schemas['WordState']

let dbp: Promise<IDBPDatabase> | null = null
/** Queued attempts remember which student made them: on a shared tablet, attempts left over from
 * one child (logged out while offline) must never be uploaded under the next child's session. */
interface Queued {
  id: string
  owner: string | null
  attempt: Attempt
}
const memoryQueue: Queued[] = [] // fallback when IndexedDB is unavailable (private mode, tests)
let owner: string | null = null

/** Set the logged-in student; only their queued attempts are uploaded. */
export function setAttemptOwner(studentId: string | null) {
  owner = studentId
}

// records written before owners existed were plain attempts
const asQueued = (r: Queued | Attempt): Queued => ('attempt' in r ? r : { id: r.id, owner: null, attempt: r })
const mine = (q: Queued) => owner !== null && q.owner === owner

function db(): Promise<IDBPDatabase> | null {
  if (typeof indexedDB === 'undefined') return null
  dbp ??= openDB('vocab-builder', 1, {
    upgrade(d) {
      d.createObjectStore('attempts', { keyPath: 'id' })
    },
  })
  return dbp
}

let flushCount = 20
let batchMax = 200
const listeners = new Set<(states: WordState[]) => void>()

export function configureAttempts(opts: { flushCount: number; batchMax: number }) {
  flushCount = opts.flushCount
  batchMax = opts.batchMax
}

/** Subscribe to authoritative word states returned by the server after uploads. */
export function onWordStates(fn: (states: WordState[]) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

async function readAll(limit: number): Promise<Attempt[]> {
  const pick = (all: Queued[]) =>
    all
      .filter(mine)
      .map((q) => q.attempt)
      .sort((a, b) => a.clientTs.localeCompare(b.clientTs))
      .slice(0, limit)
  const d = db()
  if (!d) return pick(memoryQueue)
  try {
    const records = (await (await d).getAll('attempts')) as (Queued | Attempt)[]
    return pick([...records.map(asQueued), ...memoryQueue])
  } catch {
    return pick(memoryQueue)
  }
}

async function remove(ids: string[]) {
  const set = new Set(ids)
  for (let i = memoryQueue.length - 1; i >= 0; i--) if (set.has(memoryQueue[i].id)) memoryQueue.splice(i, 1)
  const d = db()
  if (!d) return
  try {
    const tx = (await d).transaction('attempts', 'readwrite')
    await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
  } catch {
    /* ignore */
  }
}

export async function pendingCount(): Promise<number> {
  const d = db()
  if (!d) return memoryQueue.filter(mine).length
  try {
    const records = (await (await d).getAll('attempts')) as (Queued | Attempt)[]
    return records.map(asQueued).filter(mine).length + memoryQueue.filter(mine).length
  } catch {
    return memoryQueue.filter(mine).length
  }
}

export async function enqueueAttempt(a: Attempt): Promise<void> {
  const d = db()
  const rec: Queued = { id: a.id, owner, attempt: a }
  let stored = false
  if (d) {
    try {
      await (await d).put('attempts', rec)
      stored = true
    } catch {
      /* fall through to memory */
    }
  }
  if (!stored) memoryQueue.push(rec)
  if ((await pendingCount()) >= flushCount) void flushAttempts()
}

let flushing: Promise<void> | null = null

/** Upload everything queued (in batches). Safe to call any time; concurrent calls coalesce. */
export function flushAttempts(): Promise<void> {
  flushing ??= (async () => {
    try {
      for (;;) {
        const student = owner
        const batch = await readAll(batchMax)
        if (student !== owner || batch.length === 0) return
        let res: Schemas['AttemptBatchResponse']
        try {
          res = await call(api.POST('/me/attempts:batch', { body: { attempts: batch } }))
        } catch (e) {
          // offline / server down / logged out: keep the queue, try again later
          if (e instanceof ApiFailure && e.status === 400) {
            // the whole batch was malformed (should not happen): drop it so the queue can't jam
            await remove(batch.map((a) => a.id))
          }
          return
        }
        await remove([...res.acceptedIds, ...res.duplicateIds, ...res.rejected.map((r) => r.id)])
        if (owner !== student) return
        if (res.wordStates.length) listeners.forEach((fn) => fn(res.wordStates))
        if (batch.length < batchMax) return
      }
    } finally {
      flushing = null
    }
  })()
  return flushing
}

let started = false
/** Install the background flush triggers once per page load. */
export function startAttemptSync() {
  if (typeof window === 'undefined') return
  void flushAttempts()
  if (started) return
  started = true
  window.addEventListener('online', () => void flushAttempts())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAttempts()
  })
  setInterval(() => void flushAttempts(), 30_000)
}
