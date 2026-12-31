import { wordListeners } from './wordUpdates'
import { openDB, type IDBPDatabase } from 'idb'
import { useEffect, useState } from 'react'
import { photoBase64 } from '../dictation/photo'
import { api, ApiFailure, call, type Schemas } from './api'
import { uuid } from './rng'
import { forgetStudent, useSession } from './session'
import type { Attempt } from './types'

export const STORAGE_WARNING = '这台设备存不下，联网交上后再离开'
export const MAX_PHOTO_DRAFT_TOTAL_BYTES = 4 * 1024 * 1024
export type DictationVerdict = Schemas['DictationVerdict']
export interface StoredPhotoDraft {
  id: string
  blob: Blob
  width: number
  height: number
  problem: 'dark' | 'blurry' | null
}
type Paper = { kind: 'dictation_photos'; photos: (Blob | string)[]; photoIds?: string[] }
  | { kind: 'dictation_check'; verdicts: DictationVerdict[] }
type Payload = (Paper & { dictationId: string })
  | { kind: 'reading'; unitId: string; clientTs: string }
  | { kind: 'progress'; unitId: string; body: Schemas['UnitProgressUpdate'] }
  | { kind: 'attempt'; attempt: Attempt }
  | { kind: 'study_time'; slice: Schemas['StudySlice'] }
  | { kind: 'recording'; blob: Blob; meta: import('./recordings').RecordingMeta; clientTs: string; storageKey?: string }
  | { kind: 'notice' }
export type OutboxEntry = Payload & {
  id: string; studentId: string; taskId?: string; version: string; createdAt: number
  state: 'pending' | 'failed'; error?: string; code?: string
}
type Draft = { key: string; studentId: string; updatedAt: number } & (
  { kind: 'check'; verdicts: DictationVerdict[] } | { kind: 'photos'; items: StoredPhotoDraft[] })
type Result = { paper?: Schemas['Dictation']; progress?: Schemas['UnitProgress']; error?: ApiFailure; confirmed?: boolean; volatile?: boolean }
const waiting = new Map<string, Result>()
const memory = new Map<string, OutboxEntry>()
const drafts = new Map<string, Draft>()
const listeners = new Set<() => void>()
const deliveryListeners = new Set<(studentId: string, kinds: ReadonlySet<OutboxEntry['kind']>) => void>()
const notify = () => listeners.forEach(fn => fn())
export function onOutboxDelivered(fn: (studentId: string, kinds: ReadonlySet<OutboxEntry['kind']>) => void) {
  deliveryListeners.add(fn)
  return () => { deliveryListeners.delete(fn) }
}
const owner = () => useSession.getState().student?.id
const round = () => new URLSearchParams(location.search).get('task') ?? undefined
let connection: Promise<IDBPDatabase | null> | undefined
function db() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return connection ??= Promise.resolve().then(() => openDB('vb-pupil-outbox-v1', 1, {
    upgrade(d) {
      d.createObjectStore('outbox', { keyPath: 'id' })
      d.createObjectStore('drafts', { keyPath: 'key' })
    },
  })).catch(() => null)
}

export function hasVolatileWork(studentId: string) {
  return [...memory.values()].some(e => e.studentId === studentId && e.kind !== 'recording' && e.kind !== 'study_time' && e.state === 'pending') ||
    [...drafts.values()].some(d => d.studentId === studentId)
}
export function useStorageWarning(studentId?: string) {
  const [, rerender] = useState(0)
  useEffect(() => {
    const update = () => rerender(n => n + 1)
    listeners.add(update)
    return () => { listeners.delete(update) }
  }, [])
  return studentId && hasVolatileWork(studentId) ? STORAGE_WARNING : ''
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', e => {
    if (hasVolatileWork(owner() ?? '')) { e.preventDefault(); e.returnValue = true }
  })
  for (const name of ['online', 'focus']) window.addEventListener(name, () => void flushOutbox())
}

// IDB transactions resolve only on commit. The in-memory overlay wins over an
// older stored revision when quota is exceeded, including abort at commit.
// A close in the same event turn can abort even an already started IDB write.
// Bridge that short window synchronously. Photos already have a committed draft,
// so journal only their ordered ids, never serialize Blob contents as JSON.
const journalPrefix = (sid: string) => 'vb.writing.' + sid + '.'
function journal(e: OutboxEntry) {
  const key = journalPrefix(e.studentId) + e.id
  try {
    const raw = JSON.stringify(e.kind === 'dictation_photos' && e.photoIds ? { ...e, photos: [] } : e)
    localStorage.setItem(key, raw)
    return () => {
      try { if (localStorage.getItem(key) === raw) localStorage.removeItem(key) } catch { /* replay is safe */ }
    }
  } catch { return undefined }
}

export async function recoverWrites(sid: string) {
  const prefix = journalPrefix(sid)
  try {
    for (const key of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const e: OutboxEntry = JSON.parse(raw)
      if (e.studentId !== sid || key !== prefix + e.id) continue
      if (e.kind === 'dictation_photos' && !e.photos.length) {
        const items = await loadPhotoDraft(sid, e.dictationId)
        if (!items.length || JSON.stringify(items.map(p => p.id)) !== JSON.stringify(e.photoIds)) continue
        e.photos = items.map(p => p.blob)
      }
      if (localStorage.getItem(key) === raw) await persist(e)
    }
  } catch { /* unavailable storage, keep the source */ }
}

async function persist(e: OutboxEntry) {
  const committed = e.kind === 'recording' ? undefined : journal(e)
  try {
    const d = await db()
    if (!d) throw Error()
    await d.put('outbox', e)
    committed?.()
    memory.delete(e.id)
  } catch { memory.set(e.id, e) }
  notify()
  return !memory.has(e.id)
}
// Only needed while a failed delete leaves a settled revision visible on disk.
// Newer edits have a different version and must still be delivered.
const settled = new Map<string, string>()
export async function listOutbox(studentId: string, recordings = false): Promise<OutboxEntry[]> {
  const all = new Map<string, OutboxEntry>()
  const d = await db()
  try {
    if (d) for (const e of await d.getAll('outbox')) {
      if (settled.get(e.id) !== (e.version ?? e.id)) all.set(e.id, e)
    }
  } catch { /* a closed database can throw even before getAll returns a promise */ }
  memory.forEach((e, key) => all.set(key, e))
  return [...all.values()].filter(e => e.studentId === studentId && (e.kind === 'recording') === recordings).sort((a, b) => a.createdAt - b.createdAt)
}
export async function dismissOutboxEntry(id: string) {
  const d = await db()
  try { await d?.delete('outbox', id) } catch { /* still dismiss the in-memory notice */ }
  memory.delete(id)
  notify()
}
export async function resetOutboxForTests() {
  scheduled.forEach(({ timer }) => window.clearTimeout(timer))
  scheduled.clear()
  drainTime.clear()
  settled.clear()
  memory.clear()
  drafts.clear()
  waiting.clear()
  notify()
}

function matches(d: Draft | undefined, e: OutboxEntry) {
  if (d?.kind === 'check' && e.kind === 'dictation_check') return JSON.stringify(d.verdicts) === JSON.stringify(e.verdicts)
  return d?.kind === 'photos' && e.kind === 'dictation_photos' &&
    JSON.stringify(d.items.map(p => p.id)) === JSON.stringify(e.photoIds)
}
const quickKey = (id: string) => 'vb.mark.' + id
function quickDraft(id: string): Draft | undefined {
  try { return JSON.parse(localStorage.getItem(quickKey(id)) ?? 'null') } catch { return undefined }
}

// A reply owns exactly one revision. Compare and remove in the same transaction,
// including when another tab replaced the paper during the request.
async function settle(e: OutboxEntry, error?: ApiFailure) {
  const revision = e.version ?? e.id
  const notice: OutboxEntry | undefined = error && {
    id: 'notice:' + revision, version: revision, kind: 'notice', studentId: e.studentId,
    createdAt: e.createdAt, state: 'failed', error: error.message, code: error.code,
  }
  const d = await db()
  const fallback = memory.get(e.id)
  if (fallback && fallback.version !== e.version) return
  const clear = !error || error.code === 'already_published'
  let noticeStored = false
  if (d) {
    // A quota error may abort the entire transaction. Retry the removal
    // without allocating a notice, checking the revision again in that transaction.
    const remove = async (saveNotice: boolean) => {
      const tx = d.transaction(['outbox', 'drafts'], 'readwrite')
      try {
        const box = tx.objectStore('outbox')
        const ds = tx.objectStore('drafts')
        const current = await box.get(e.id)
        if ((!fallback && (!current || current.version !== e.version)) || (fallback && current?.createdAt > e.createdAt)) {
          await tx.done
          return false
        }
        if (saveNotice && notice) await box.put(notice)
        await box.delete(e.id)
        if (clear && matches(await ds.get(e.id), e)) await ds.delete(e.id)
        await tx.done
        return true
      } catch (err) {
        await tx.done.catch(() => {})
        throw err
      }
    }
    try {
      if (!await remove(!!notice)) return
      noticeStored = !!notice
    } catch {
      try {
        if (!await remove(false)) return
      } catch { settled.set(e.id, revision) }
    }
  }
  if (memory.get(e.id) === fallback) memory.delete(e.id)
  if (fallback) {
    try {
      const key = journalPrefix(e.studentId) + e.id
      if (JSON.parse(localStorage.getItem(key) ?? 'null')?.version === e.version) localStorage.removeItem(key)
    } catch { /* unavailable */ }
  }
  if (notice && !noticeStored) memory.set(notice.id, notice)
  if (clear && matches(drafts.get(e.id), e)) drafts.delete(e.id)
  if (clear && e.kind === 'dictation_check' && matches(quickDraft(e.id), e)) {
    try { localStorage.removeItem(quickKey(e.id)) } catch { /* unavailable */ }
  }
  notify()
}

const running = new Map<string, Promise<boolean>>()
const again = new Set<string>()
const drainTime = new Set<string>()
let attemptOwner: string | null = null
export function setQueueOwner(id: string | null) { attemptOwner = id }
let batchMax = 200
export function setBatchMax(n: number) { batchMax = n }
const currentOwner = () => owner() ?? attemptOwner

async function send(e: OutboxEntry, batch: OutboxEntry[]): Promise<'delivered' | 'rejected' | 'retry'> {
  const session = useSession.getState().student
  const headers = { 'X-Pupil-ID': e.studentId }
  const result = waiting.get(e.version) ?? {}
  try {
    switch (e.kind) {
      case 'attempt': {
        const attempts = batch.flatMap(x => x.kind === 'attempt' ? [x.attempt] : [])
        const r = await call(api.POST('/me/attempts:batch', { headers, body: { attempts } }))
        const ok = new Set([...r.acceptedIds, ...r.duplicateIds])
        let acceptedAny = false
        for (const x of batch) {
          const rejection = r.rejected.find(v => v.id === x.id)
          if (!ok.has(x.id) && !rejection) return 'retry'
          if (ok.has(x.id)) acceptedAny = true
          await settle(x, rejection ? new ApiFailure(400, rejection) : undefined)
        }
        if (currentOwner() === e.studentId && r.wordStates.length) wordListeners.forEach(fn => fn(r.wordStates))
        return acceptedAny ? 'delivered' : 'rejected'
      }
      case 'study_time': {
        const now = Date.now()
        const slices = batch.flatMap(item => {
          if (item.kind !== 'study_time') return []
          const { taskId, part, unitId, start, end } = item.slice
          const durationMs = Date.parse(end) - Date.parse(start)
          const ageMs = Math.max(0, now - Date.parse(end))
          if (!(durationMs > 0 && durationMs <= 20000 && ageMs <= 2592000000)) return []
          return [{ id: item.id, taskId, part, unitId, durationMs, ageMs, endedAt: end }]
        })
        if (slices.length) {
          try {
            await call(api.POST('/me/study-time/batch', { headers, body: { slices } }))
          } catch (error) {
            if (!(error instanceof ApiFailure) || error.status !== 400 || error.code === 'account_changed') throw error
            // An open tab may outlive a rollback. Preserve IDs and relative ages.
            if (currentOwner() !== e.studentId) return 'retry'
            const legacy = slices.map(({ id, taskId, part, unitId, durationMs, ageMs }) =>
              ({ id, taskId, part, unitId, durationMs, ageMs }))
            await call(api.POST('/me/study-time/batch', { headers, body: { slices: legacy } }))
          }
        }
        await Promise.all(batch.map(item => settle(item)))
        return 'delivered'
      }
      case 'reading':
        await call(api.POST('/me/readings', { headers, body: { id: e.id, unitId: e.unitId, clientTs: e.clientTs } }))
        break
      case 'progress':
        result.progress = await call(api.PUT('/me/units/{unitId}/progress', { headers, params: { path: { unitId: e.unitId } }, body: e.body }))
        break
      case 'dictation_photos': {
        let photos: string[]
        try {
          photos = await Promise.all(e.photos.map(p => typeof p === 'string' ? p : photoBase64(p)))
        } catch {
          throw new ApiFailure(400, { code: 'unreadable_photo', message: '照片无法读取，请重新拍照后提交。' })
        }
        result.paper = await call(api.POST('/me/dictations/{id}/submit', { headers, params: { path: { id: e.dictationId } }, body: { photos } }))
        break
      }
      case 'dictation_check':
        result.paper = await call(api.POST('/me/dictations/{id}/check', { headers, params: { path: { id: e.dictationId } }, body: { verdicts: e.verdicts } }))
        break
    }
    if ('dictationId' in e && (!result.paper || result.paper.id !== e.dictationId ||
      result.paper.studentId !== e.studentId || result.paper.status === 'assigned')) return 'retry'
    await settle(e)
    result.confirmed = true
    return 'delivered'
  } catch (err) {
    // A stale session needs a fresh login. Keep its work, but never end a newer session.
    if (err instanceof ApiFailure && err.status === 403 && err.code === 'csrf_failed') {
      if (session?.id === e.studentId && useSession.getState().student === session) forgetStudent()
      return 'retry'
    }
    if (e.kind === 'study_time') {
      if (!(err instanceof ApiFailure) || err.status < 400 || err.status >= 500 || [401,408,429].includes(err.status) || err.code === 'account_changed') return 'retry'
      // A permanent refusal only condemns a single isolated slice.
      if (batch.length > 1) {
        const mid = Math.floor(batch.length / 2)
        for (const group of [batch.slice(0, mid), batch.slice(mid)]) {
          if (currentOwner() !== e.studentId || await send(group[0], group) === 'retry') return 'retry'
        }
      } else await settle(e)
      return 'rejected'
    }
    if (!(err instanceof ApiFailure) || err.status < 400 || err.status >= 500 ||
      [401,408,429].includes(err.status) || err.code === 'account_changed') return 'retry'
    result.error = err
    await settle(e, err)
    return 'rejected'
  }
}

export async function flushOutbox(studentId = currentOwner(), includeTime = true): Promise<boolean> {
  if (!studentId || currentOwner() !== studentId) return false
  // A boundary reached during an in-flight progress write must still drain the clock.
  if (includeTime) {
    drainTime.add(studentId)
    window.clearTimeout(scheduled.get(studentId)?.timer)
    scheduled.delete(studentId)
  }
  const active = running.get(studentId)
  if (active) { again.add(studentId); return active }
  const run = async () => {
    let refresh = false
    const deliveredKinds = new Set<OutboxEntry['kind']>()
    try {
      do {
        again.delete(studentId)
        const withTime = drainTime.delete(studentId)
        const pending = (await listOutbox(studentId)).filter(e => e.state === 'pending' && (withTime || e.kind !== 'study_time'))
          .sort((a, b) => Number(a.kind === 'study_time') - Number(b.kind === 'study_time'))
        while (pending.length) {
          if (currentOwner() !== studentId) return false
          const e = pending.shift()!
          const batch = [e]
          if (e.kind === 'study_time') {
            while (batch.length < 256 && pending[0]?.kind === 'study_time') batch.push(pending.shift()!)
          }
          if (e.kind === 'attempt') {
            while (batch.length < batchMax && pending[0]?.kind === 'attempt') batch.push(pending.shift()!)
          }
          const outcome = await send(e, batch)
          if (outcome === 'retry') return false
          if (outcome === 'delivered' && e.kind !== 'study_time') {
            deliveredKinds.add(e.kind)
            if (e.kind !== 'attempt' && (e.kind !== 'progress' || e.body.readingComplete)) refresh = true
          }
        }
      } while (again.has(studentId))
      return true
    } finally {
      running.delete(studentId)
      if (deliveredKinds.size > 0 && currentOwner() === studentId) {
        if (refresh && owner() === studentId) {
          void useSession.getState().loadGarden()
          void useSession.getState().loadHome()
        }
        deliveryListeners.forEach(fn => fn(studentId, deliveredKinds))
      }
    }
  }
  const promise = run().catch(() => false)
  running.set(studentId, promise)
  return promise
}

function entry(studentId: string, id: string, payload: Payload): OutboxEntry {
  return { ...payload, studentId, id, version: uuid(), taskId: round(), createdAt: Date.now(), state: 'pending' }
}
async function deliver(e: OutboxEntry) {
  const result: Result = {}
  waiting.set(e.version, result)
  try {
    const boundary = e.kind !== 'progress' || !!(e.body.completed || e.body.readingComplete)
    if (boundary && currentOwner() === e.studentId) document.dispatchEvent(new Event('study-finish'))
    result.volatile = !await persist(e)
    await flushOutbox(e.studentId, boundary)
    return result
  } finally { waiting.delete(e.version) }
}
// Journal each heartbeat immediately, but share one request across heartbeats.
// A completed part, reconnect or focus may drain these sooner.
const scheduled = new Map<string, { first: number; timer: number }>()
export async function enqueueStudyTime(studentId: string, slice: Schemas['StudySlice']) {
  await persist({ ...entry(studentId, uuid(), { kind: 'study_time', slice }), taskId: slice.taskId })
  // Send on an actual heartbeat. Sending partway through quiet thinking would
  // advance the server's wall-clock limit before the next action confirms it.
  const previous = scheduled.get(studentId)
  window.clearTimeout(previous?.timer)
  const now = performance.now()
  const first = previous?.first ?? now
  if (now - first >= 24_000) {
    void flushOutbox(studentId)
    return
  }
  const delay = Math.max(15_000, 25_000 - (now - first))
  const timer = window.setTimeout(() => {
    scheduled.delete(studentId)
    void flushOutbox(studentId)
  }, delay)
  scheduled.set(studentId, { first, timer })
}
export function storeAttempt(studentId: string, attempt: Attempt) {
  return persist(entry(studentId, attempt.id, { kind: 'attempt', attempt }))
}
export async function savePosition(studentId: string, unitId: string, body: Schemas['UnitProgressUpdate']) {
  const eventId = uuid()
  const e = entry(studentId, eventId, { kind: 'progress', unitId, body: { ...body, eventId } })
  e.taskId = body.taskId
  return deliver(e)
}
export async function importReadings(studentId: string) {
  const key = 'vb.readings.pending.' + studentId
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return
    for (const { id, unitId, clientTs } of JSON.parse(raw)) {
      if (!await persist(entry(studentId, id, { kind: 'reading', unitId, clientTs }))) return
    }
    if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
  } catch { /* leave source intact */ }
}
export async function enqueueReading(unitId: string) {
  const sid = owner()
  return !!sid && !!(await deliver(entry(sid, uuid(), { kind: 'reading', unitId, clientTs: new Date().toISOString() }))).confirmed
}
export function queuePaper(studentId: string, dictationId: string, paper: Paper) {
  const key = (paper.kind === 'dictation_check' ? 'check:' : 'photos:') + studentId + ':' + dictationId
  return deliver(entry(studentId, key, { ...paper, dictationId }))
}
export async function enqueueDictationCheck(id: string, verdicts: DictationVerdict[]) {
  const sid = owner()
  return !!sid && !!(await queuePaper(sid, id, { kind: 'dictation_check', verdicts })).confirmed
}
export async function enqueueDictationPhotos(id: string, photos: string[]) {
  const sid = owner()
  return !!sid && !!(await queuePaper(sid, id, { kind: 'dictation_photos', photos })).confirmed
}

async function draft(key: string): Promise<Draft | undefined> {
  const d = await db()
  try { return drafts.get(key) ?? quickDraft(key) ?? await d?.get('drafts', key) }
  catch { return undefined }
}
async function saveDraft(rec: Draft) {
  if (rec.kind === 'check') {
    // The tab can close synchronously after a toggle, before IDB even opens.
    try { localStorage.setItem(quickKey(rec.key), JSON.stringify(rec)) } catch { /* IDB below */ }
  }
  try {
    const d = await db()
    if (!d) throw Error()
    await d.put('drafts', rec)
    drafts.delete(rec.key)
  } catch { drafts.set(rec.key, rec) }
  notify()
}
export async function loadCheckDraft(sid: string, id: string) {
  const d = await draft('check:' + sid + ':' + id)
  return d?.kind === 'check' ? d.verdicts : null
}
export async function loadPhotoDraft(sid: string, id: string) {
  const d = await draft('photos:' + sid + ':' + id)
  return d?.kind === 'photos' ? d.items : []
}
export function saveCheckDraft(studentId: string, id: string, verdicts: DictationVerdict[]) {
  return saveDraft({ key: 'check:' + studentId + ':' + id, studentId, updatedAt: Date.now(), kind: 'check', verdicts })
}
export async function savePhotoDraft(studentId: string, id: string, items: StoredPhotoDraft[]) {
  const rec: Draft = { key: 'photos:' + studentId + ':' + id, studentId, updatedAt: Date.now(), kind: 'photos', items }
  if (items.reduce((n, x) => n + x.blob.size, 0) > MAX_PHOTO_DRAFT_TOTAL_BYTES) {
    drafts.set(rec.key, rec)
    notify()
    return false
  }
  await saveDraft(rec)
  return true
}
export async function clearDictationDrafts(sid: string, id: string) {
  const d = await db()
  for (const key of ['photos:' + sid + ':' + id, 'check:' + sid + ':' + id]) {
    drafts.delete(key)
    try { localStorage.removeItem(quickKey(key)) } catch { /* unavailable */ }
    await d?.delete('drafts', key)
  }
}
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

  const mine = entries.filter(e => e.studentId === studentId && e.kind !== 'study_time')
  const pendingCount = new Set(mine.filter(e => e.state === 'pending').map(e =>
    e.kind === 'progress' ? [e.taskId, e.unitId, e.body.position.reading ? 'read' : 'learn'].join(':')
      : e.kind === 'attempt' ? [e.taskId, e.attempt.unitId, 'learn'].join(':') : e.id)).size
  const failedItems = mine.filter((e) => e.state === 'failed')

  return {
    entries: mine,
    pendingCount,
    failedItems,
    dismissFailed: (id: string) => void dismissOutboxEntry(id),
    retryNow: () => void flushOutbox(studentId),
  }
}

// Same durable store, independent transport: a large upload must never hold up an answer.
export type AudioEntry = Extract<OutboxEntry, {kind:'recording'}>
export const saveAudio = (e: AudioEntry) => persist(e)
export const finishAudio = (e: AudioEntry) => settle(e)
