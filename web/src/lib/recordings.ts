import { api, call, type Schemas } from './api'
import { useSession } from './session'
import { uuid } from './rng'

/**
 * Upload a read-aloud recording (spec 5.3 / 8.4): ask for a short-lived signed upload URL,
 * PUT the audio there, then register the metadata so the teacher can replay it.
 * Failed uploads (offline) are retried when the network comes back.
 */
export interface RecordingMeta {
  unitId: string
  textId: string
  sentenceId: string
  activity: Schemas['RecordingActivity']
  durationMs?: number
}

type ContentType = Schemas['RecordingContentType']
const ALLOWED: ContentType[] = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav']

interface PendingRecording { owner: string; id: string; blob: Blob; meta: RecordingMeta; clientTs: string }
const pending: PendingRecording[] = []
const currentOwner = () => useSession.getState().student?.id

async function send({ owner, id, blob, meta, clientTs }: PendingRecording) {
  const base = (blob.type.split(';')[0] || 'audio/webm') as ContentType
  const contentType = ALLOWED.includes(base) ? base : 'audio/webm'
  const up = await call(
    api.POST('/me/recordings:upload-url', {
      body: { recordingId: id, unitId: meta.unitId, textId: meta.textId, sentenceId: meta.sentenceId, activity: meta.activity, contentType, sizeBytes: blob.size },
    }),
  )
  if (owner !== currentOwner()) throw new Error('student changed')
  const put = await fetch(up.uploadUrl, { method: up.method, headers: up.headers, body: blob, credentials: 'same-origin' })
  if (!put.ok) throw new Error(`upload ${put.status}`)
  if (owner !== currentOwner()) throw new Error('student changed')
  await call(
    api.POST('/me/recordings', {
      body: { id, unitId: meta.unitId, textId: meta.textId, sentenceId: meta.sentenceId, activity: meta.activity, storageKey: up.storageKey, durationMs: meta.durationMs ?? null, clientTs },
    }),
  )
}

export function uploadRecording(blob: Blob, meta: RecordingMeta): void {
  const owner = currentOwner()
  if (!owner) return
  const item = { owner, id: uuid(), blob, meta, clientTs: new Date().toISOString() }
  void send(item).catch(() => pending.push(item))
}

function retryRecordings() {
  for (const item of pending.splice(0)) {
    if (item.owner === currentOwner()) void send(item).catch(() => pending.push(item))
    else pending.push(item)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', retryRecordings)
  useSession.subscribe((now, prev) => {
    if (now.student && prev.student?.id !== now.student.id) retryRecordings()
  })
}
