import { useEffect, useState } from 'react'
import { api, ApiFailure, call, type Schemas } from './api'
import { uuid } from './rng'
import { useSession } from './session'

/**
 * Unified IndexedDB Outbox + Draft Store for pupil work (Codex 2 & 4):
 * - Outbox entries (readings, dictation photos, self-check verdicts) are keyed individually by `id`
 *   and scoped by `studentId`. Adding B while A is flushing NEVER overwrites B.
 * - Removed ONLY on 2xx success (or idempotent already_published).
 * - 401 keeps entries pending for this studentId until they sign in again.
 * - Network/5xx keeps entries pending and retries automatically on reconnect/focus/login.
 * - Final 4xx refusal marks entry `failed` with server's message so the child sees why.
 * - Drafts persist in-progress dictation photos (with strict byte cap) and self-check verdicts
 *   across page leaves, reloads, offline periods, and tablet background eviction.
 */

export type DictationVerdict = Schemas['DictationVerdict']

export type OutboxEntry =
  | {
      id: string
      studentId: string
      kind: 'reading'
      unitId: string
      clientTs: string
      createdAt: number
      state: 'pending' | 'failed'
      error?: string
      code?: string
    }
  | {
      id: string
      studentId: string
      kind: 'dictation_photos'
      dictationId: string
      photos: string[]
      createdAt: number
      state: 'pending' | 'failed'
      error?: string
      code?: string
    }
  | {
      id: string
      studentId: string
      kind: 'dictation_check'
      dictationId: string
      verdicts: DictationVerdict[]
      createdAt: number
      state: 'pending' | 'failed'
      error?: string
      code?: string
    }

export interface StoredPhotoDraft {
  id: string
  blob: Blob
  width: number
  height: number
  problem: 'dark' | 'blurry' | null
}

type DraftRecord =
  | { key: string; studentId: string; kind: 'photos'; dictationId: string; items: StoredPhotoDraft[]; updatedAt: number }
  | { key: string; studentId: string; kind: 'check'; dictationId: string; verdicts: DictationVerdict[]; updatedAt: number }

const DB_NAME = 'vb-pupil-outbox-v1'
const DB_VERSION = 1
const OUTBOX_STORE = 'outbox'
const DRAFT_STORE = 'drafts'

export const MAX_PHOTO_DRAFT_TOTAL_BYTES = 4 * 1024 * 1024 // 4 MiB total cap across <= 6 photos

// In-memory fallback for environments without IndexedDB (e.g. jsdom unit tests)
const memOutbox = new Map<string, OutboxEntry>()
const memDrafts = new Map<string, DraftRecord>()

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION)
        req.onupgradeneeded = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
            db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' })
          }
          if (!db.objectStoreNames.contains(DRAFT_STORE)) {
            db.createObjectStore(DRAFT_STORE, { keyPath: 'key' })
          }
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }
  return dbPromise
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openDb()
  if (!db) {
    if (storeName === OUTBOX_STORE) {
      const e = value as unknown as OutboxEntry
      memOutbox.set(e.id, e)
    } else {
      const d = value as unknown as DraftRecord
      memDrafts.set(d.key, d)
    }
    return
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    tx.objectStore(storeName).put(value)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openDb()
  if (!db) {
    if (storeName === OUTBOX_STORE) memOutbox.delete(key)
    else memDrafts.delete(key)
    return
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    tx.objectStore(storeName).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openDb()
  if (!db) {
    return ((storeName === OUTBOX_STORE ? memOutbox.get(key) : memDrafts.get(key)) as unknown as T) ?? null
  }
  return new Promise<T | null>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly')
    const req = tx.objectStore(storeName).get(key)
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null)
    req.onerror = () => reject(req.error)
  })
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb()
  if (!db) {
    const vals = storeName === OUTBOX_STORE ? [...memOutbox.values()] : [...memDrafts.values()]
    return vals as unknown as T[]
  }
  return new Promise<T[]>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly')
    const req = tx.objectStore(storeName).getAll()
    req.onsuccess = () => resolve((req.result as T[] | undefined) ?? [])
    req.onerror = () => reject(req.error)
  })
}

// ---------------------------------------------------------------- listeners & online wiring

const listeners = new Set<() => void>()
function notify() {
  listeners.forEach((fn) => fn())
}

let listenersWired = false
function ensureNetworkListeners() {
  if (listenersWired || typeof window === 'undefined') return
  listenersWired = true
  const tryFlush = () => {
    if (!navigator.onLine) return
    void flushOutbox()
  }
  window.addEventListener('online', tryFlush)
  window.addEventListener('focus', tryFlush)
}

// ---------------------------------------------------------------- outbox operations

export async function listOutbox(studentId: string): Promise<OutboxEntry[]> {
  const all = await idbGetAll<OutboxEntry>(OUTBOX_STORE)
  return all.filter((e) => e.studentId === studentId).sort((a, b) => a.createdAt - b.createdAt)
}

export async function dismissOutboxEntry(id: string): Promise<void> {
  await idbDelete(OUTBOX_STORE, id)
  notify()
}

export async function resetOutboxForTests(): Promise<void> {
  memOutbox.clear()
  memDrafts.clear()
  activeFlush = null
  rerunRequested = false
  notify()
}

async function sendEntry(entry: OutboxEntry): Promise<'ok' | 'keep' | { failed: string; code: string }> {
  try {
    if (entry.kind === 'reading') {
      await call(
        api.POST('/me/readings', {
          body: { id: entry.id, unitId: entry.unitId, clientTs: entry.clientTs },
        }),
      )
      return 'ok'
    }
    if (entry.kind === 'dictation_photos') {
      await call(
        api.POST('/me/dictations/{id}/submit', {
          params: { path: { id: entry.dictationId } },
          body: { photos: entry.photos },
        }),
      )
      return 'ok'
    }
    await call(
      api.POST('/me/dictations/{id}/check', {
        params: { path: { id: entry.dictationId } },
        body: { verdicts: entry.verdicts },
      }),
    )
    return 'ok'
  } catch (err) {
    if (err instanceof ApiFailure) {
      // 401 -> KEEP pending for this student until they sign in again (Codex 2)
      if (err.status === 401) return 'keep'
      // Network or 5xx -> KEEP pending and retry on next online/focus
      if (err.status === 0 || err.status >= 500) return 'keep'
      // Account switched mid-flight -> KEEP pending for the original studentId
      if (err.code === 'account_changed') return 'keep'
      // Idempotent already_published on dictation_check -> server already recorded it
      if (entry.kind === 'dictation_check' && err.status === 409 && err.code === 'already_published') {
        return 'ok'
      }
      // Final 4xx refusal: surface cleanly to the pupil rather than dropping silently
      return { failed: err.message, code: err.code }
    }
    return 'keep'
  }
}

let activeFlush: Promise<boolean> | null = null
let rerunRequested = false

/**
 * Flush all pending outbox entries for the currently signed-in student.
 * Concurrency-safe: if another entry is enqueued while a flush is running,
 * `rerunRequested` forces a fresh pass right after the current pass finishes
 * and individual record puts/deletes never overwrite concurrent additions.
 * Returns true iff zero pending entries remain for the active student.
 */
export async function flushOutbox(targetStudentId?: string): Promise<boolean> {
  ensureNetworkListeners()
  const studentId = targetStudentId ?? useSession.getState().student?.id
  if (!studentId) return false

  if (activeFlush) {
    rerunRequested = true
    await activeFlush
    // After the active pass completes, check whether anything is still pending for this student
    const left = (await listOutbox(studentId)).filter((e) => e.state === 'pending')
    return left.length === 0
  }

  const run = (async (): Promise<boolean> => {
    let anySent = false
    try {
      do {
        rerunRequested = false
        const currentSid = useSession.getState().student?.id
        if (!currentSid || currentSid !== studentId) return false
        const pending = (await listOutbox(studentId)).filter((e) => e.state === 'pending')
        for (const entry of pending) {
          if (useSession.getState().student?.id !== studentId) return false
          const outcome = await sendEntry(entry)
          if (outcome === 'ok') {
            await idbDelete(OUTBOX_STORE, entry.id)
            anySent = true
            notify()
          } else if (outcome === 'keep') {
            // Stop this pass on 401/offline/5xx; keep every pending item untouched
            rerunRequested = false
            return false
          } else {
            await idbPut(OUTBOX_STORE, {
              ...entry,
              state: 'failed',
              error: outcome.failed,
              code: outcome.code,
            } satisfies OutboxEntry)
            notify()
          }
        }
      } while (rerunRequested)

      const remaining = (await listOutbox(studentId)).filter((e) => e.state === 'pending')
      return remaining.length === 0
    } finally {
      activeFlush = null
      if (anySent && useSession.getState().student?.id === studentId) {
        void useSession.getState().loadGarden()
        void useSession.getState().loadHome()
      }
    }
  })()

  activeFlush = run
  return run
}

/**
 * Enqueue a reading completion and attempt immediate delivery.
 * Returns true ONLY when the server has confirmed receipt (never lies on 401 or offline).
 */
export async function enqueueReading(unitId: string): Promise<boolean> {
  ensureNetworkListeners()
  const studentId = useSession.getState().student?.id
  if (!studentId) return false
  const entry: OutboxEntry = {
    id: uuid(),
    studentId,
    kind: 'reading',
    unitId,
    clientTs: new Date().toISOString(),
    createdAt: Date.now(),
    state: 'pending',
  }
  await idbPut(OUTBOX_STORE, entry)
  notify()
  await flushOutbox(studentId)
  // Verify THIS specific entry was removed (confirmed 2xx) rather than kept or failed
  const stillThere = await idbGet<OutboxEntry>(OUTBOX_STORE, entry.id)
  return stillThere === null
}

/**
 * Enqueue dictation photos for guaranteed background submission when offline/5xx.
 */
export async function enqueueDictationPhotos(dictationId: string, photos: string[]): Promise<boolean> {
  ensureNetworkListeners()
  const studentId = useSession.getState().student?.id
  if (!studentId) return false
  const entry: OutboxEntry = {
    id: `photos:${studentId}:${dictationId}`,
    studentId,
    kind: 'dictation_photos',
    dictationId,
    photos,
    createdAt: Date.now(),
    state: 'pending',
  }
  await idbPut(OUTBOX_STORE, entry)
  notify()
  await flushOutbox(studentId)
  const stillThere = await idbGet<OutboxEntry>(OUTBOX_STORE, entry.id)
  return stillThere === null
}

/**
 * Enqueue self-check verdicts for guaranteed background submission when offline/5xx.
 */
export async function enqueueDictationCheck(dictationId: string, verdicts: DictationVerdict[]): Promise<boolean> {
  ensureNetworkListeners()
  const studentId = useSession.getState().student?.id
  if (!studentId) return false
  const entry: OutboxEntry = {
    id: `check:${studentId}:${dictationId}`,
    studentId,
    kind: 'dictation_check',
    dictationId,
    verdicts,
    createdAt: Date.now(),
    state: 'pending',
  }
  await idbPut(OUTBOX_STORE, entry)
  notify()
  await flushOutbox(studentId)
  const stillThere = await idbGet<OutboxEntry>(OUTBOX_STORE, entry.id)
  return stillThere === null
}

// ---------------------------------------------------------------- drafts (photos & self-check)

const photoDraftKey = (studentId: string, dictationId: string) => `photos:${studentId}:${dictationId}`
const checkDraftKey = (studentId: string, dictationId: string) => `check:${studentId}:${dictationId}`

export async function loadPhotoDraft(studentId: string, dictationId: string): Promise<StoredPhotoDraft[]> {
  const rec = await idbGet<DraftRecord>(DRAFT_STORE, photoDraftKey(studentId, dictationId))
  return rec && rec.kind === 'photos' ? rec.items : []
}

export async function savePhotoDraft(studentId: string, dictationId: string, items: StoredPhotoDraft[]): Promise<boolean> {
  if (items.length === 0) {
    await clearPhotoDraft(studentId, dictationId)
    return true
  }
  const totalBytes = items.reduce((sum, p) => sum + p.blob.size, 0)
  if (totalBytes > MAX_PHOTO_DRAFT_TOTAL_BYTES) {
    return false
  }
  await idbPut<DraftRecord>(DRAFT_STORE, {
    key: photoDraftKey(studentId, dictationId),
    studentId,
    kind: 'photos',
    dictationId,
    items,
    updatedAt: Date.now(),
  })
  return true
}

export async function clearPhotoDraft(studentId: string, dictationId: string): Promise<void> {
  await idbDelete(DRAFT_STORE, photoDraftKey(studentId, dictationId))
}

export async function loadCheckDraft(studentId: string, dictationId: string): Promise<DictationVerdict[] | null> {
  const rec = await idbGet<DraftRecord>(DRAFT_STORE, checkDraftKey(studentId, dictationId))
  return rec && rec.kind === 'check' ? rec.verdicts : null
}

export async function saveCheckDraft(studentId: string, dictationId: string, verdicts: DictationVerdict[]): Promise<void> {
  await idbPut<DraftRecord>(DRAFT_STORE, {
    key: checkDraftKey(studentId, dictationId),
    studentId,
    kind: 'check',
    dictationId,
    verdicts,
    updatedAt: Date.now(),
  })
}

export async function clearCheckDraft(studentId: string, dictationId: string): Promise<void> {
  await idbDelete(DRAFT_STORE, checkDraftKey(studentId, dictationId))
}

export async function clearDictationDrafts(studentId: string, dictationId: string): Promise<void> {
  await Promise.all([clearPhotoDraft(studentId, dictationId), clearCheckDraft(studentId, dictationId)])
}

// ---------------------------------------------------------------- React summary hook

export function useOutboxSummary(studentId: string | undefined) {
  const [entries, setEntries] = useState<OutboxEntry[]>([])

  useEffect(() => {
    if (!studentId) {
      setEntries([])
      return
    }
    let alive = true
    const sync = () => {
      void listOutbox(studentId).then((list) => {
        if (alive) setEntries(list)
      })
    }
    sync()
    listeners.add(sync)
    return () => {
      alive = false
      listeners.delete(sync)
    }
  }, [studentId])

  const pendingCount = entries.filter((e) => e.state === 'pending').length
  const failedItems = entries.filter((e) => e.state === 'failed')

  return {
    pendingCount,
    failedItems,
    dismissFailed: (id: string) => void dismissOutboxEntry(id),
    retryNow: () => void flushOutbox(studentId),
  }
}
