import { api, call, type Schemas } from './api'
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

const pending: { id: string; blob: Blob; meta: RecordingMeta; clientTs: string }[] = []

async function send(id: string, blob: Blob, meta: RecordingMeta, clientTs: string) {
  const base = (blob.type.split(';')[0] || 'audio/webm') as ContentType
  const contentType = ALLOWED.includes(base) ? base : 'audio/webm'
  const up = await call(
    api.POST('/me/recordings:upload-url', {
      body: { recordingId: id, unitId: meta.unitId, textId: meta.textId, sentenceId: meta.sentenceId, activity: meta.activity, contentType, sizeBytes: blob.size },
    }),
  )
  const put = await fetch(up.uploadUrl, { method: up.method, headers: up.headers, body: blob, credentials: 'same-origin' })
  if (!put.ok) throw new Error(`upload ${put.status}`)
  await call(
    api.POST('/me/recordings', {
      body: { id, unitId: meta.unitId, textId: meta.textId, sentenceId: meta.sentenceId, activity: meta.activity, storageKey: up.storageKey, durationMs: meta.durationMs ?? null, clientTs },
    }),
  )
}

export function uploadRecording(blob: Blob, meta: RecordingMeta): void {
  const item = { id: uuid(), blob, meta, clientTs: new Date().toISOString() }
  void send(item.id, item.blob, item.meta, item.clientTs).catch(() => pending.push(item))
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    for (const item of pending.splice(0)) void send(item.id, item.blob, item.meta, item.clientTs).catch(() => pending.push(item))
  })
}
