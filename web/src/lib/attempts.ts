import { openDB } from 'idb'
import { flushOutbox, listOutbox, setBatchMax, setQueueOwner, storeAttempt } from './outbox'
import type { Attempt } from './types'

let owner: string | null = null
let flushCount = 20

export function setAttemptOwner(studentId: string | null) {
  owner = studentId
  setQueueOwner(studentId)
}
export function configureAttempts(opts: { flushCount: number; batchMax: number }) {
  flushCount = opts.flushCount
  setBatchMax(opts.batchMax)
}
export { onWordStates } from './wordUpdates'
export async function pendingCount() {
  return owner ? (await listOutbox(owner)).filter(e => e.kind === 'attempt').length : 0
}
export async function enqueueAttempt(a: Attempt) {
  if (!owner) return
  await storeAttempt(owner, a)
  if ((await pendingCount()) >= flushCount) void flushAttempts()
}
export async function flushAttempts() {
  // A stage may end after a single answer. The part clock has its own cadence.
  if (owner) await flushOutbox(owner, false)
}

async function migrate(sid: string) {
  if (typeof indexedDB === 'undefined') return
  const old = await openDB('vocab-builder', 1, {
    upgrade(d) { d.createObjectStore('attempts', { keyPath: 'id' }) },
  })
  try {
    for (const rec of await old.getAll('attempts')) {
      if (rec.owner === sid && await storeAttempt(sid, rec.attempt)) await old.delete('attempts', rec.id)
    }
  } finally { old.close() }
}

let started = false
export function startAttemptSync() {
  if (!owner || typeof window === 'undefined') return
  void migrate(owner).catch(() => {}).then(flushAttempts)
  if (started) return
  started = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAttempts()
  })
  setInterval(() => void flushAttempts(), 30_000)
}
