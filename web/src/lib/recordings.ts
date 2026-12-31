import { listOutbox, saveAudio, finishAudio, type AudioEntry } from './outbox'
import { api, call, ApiFailure, type Schemas } from './api'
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

const currentOwner = () => useSession.getState().student?.id

// Safari versions without WebM/Opus playback can play mono PCM. Convert on the
// recording browser (which has just played this take), before requesting a URL.
export async function portableAudio(blob: Blob) {
  if (!/^audio\/(webm|ogg)/.test(blob.type)) return blob
  const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer())
  const data = audio.getChannelData(0)
  const wav = new DataView(new ArrayBuffer(44 + data.length * 2))
  const put = (at: number, value: string) => [...value].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF')
  wav.setUint32(4, wav.byteLength - 8, true)
  put(8, 'WAVEfmt ')
  wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true)
  wav.setUint16(22, 1, true)
  wav.setUint32(24, audio.sampleRate, true)
  wav.setUint32(28, audio.sampleRate * 2, true)
  wav.setUint16(32, 2, true)
  wav.setUint16(34, 16, true)
  put(36, 'data')
  wav.setUint32(40, data.length * 2, true)
  data.forEach((v, i) => wav.setInt16(44 + 2 * i, Math.max(-32768, Math.min(32767, v * 32768)), true))
  return new Blob([wav.buffer], { type: 'audio/wav' })
}

async function send(e: AudioEntry) {
  const { studentId, id, meta, clientTs } = e
  const headers = { 'X-Pupil-ID': studentId }
  if (!e.storageKey) {
    const blob = await portableAudio(e.blob)
    const contentType = blob.type.split(';')[0] as ContentType
    if (!ALLOWED.includes(contentType) || studentId !== currentOwner()) return
    const up = await call(
      api.POST('/me/recordings:upload-url', {
        headers,
        body: {
          recordingId: id,
          unitId: meta.unitId,
          textId: meta.textId,
          sentenceId: meta.sentenceId,
          activity: meta.activity,
          contentType,
          sizeBytes: blob.size,
        },
      }),
    )
    if (studentId !== currentOwner()) return
    // Persist the intended key first. After a lost PUT response the server
    // can confirm that the object exists without another binary upload.
    e.storageKey = up.storageKey
    await saveAudio(e)
    if (studentId !== currentOwner()) return
    const put = await fetch(up.uploadUrl, {
      method: up.method,
      headers: up.headers,
      body: blob,
      credentials: 'same-origin',
    })
    if (put.status === 413) return finishAudio(e)
    if (!put.ok) throw new Error('upload')
  }
  if (studentId !== currentOwner()) return
  await call(
    api.POST('/me/recordings', {
      headers,
      body: { ...meta, id, storageKey: e.storageKey, durationMs: meta.durationMs ?? null, clientTs },
    }),
  )
  await finishAudio(e)
}

async function drain(owner: string, through: number) {
  // Trim before any network request, including during a prolonged outage.
  // Keep the newest replay per sentence and give priority to recent takes.
  const pending: AudioEntry[] = []
  const slots = new Set<string>()
  let remaining = 16 * 1024 * 1024
  for (const e of (await listOutbox(owner, true)).reverse()) {
    if (e.kind !== 'recording' || currentOwner() !== owner) return
    const m = e.meta
    const slot = JSON.stringify([m.unitId, m.textId, m.sentenceId, m.activity])
    if (
      slots.has(slot) ||
      e.blob.size > remaining ||
      pending.length >= 512 ||
      Date.now() - e.createdAt >= 90 * 86400000
    ) {
      await finishAudio(e)
      continue
    }
    slots.add(slot)
    remaining -= e.blob.size
    pending.push(e)
  }
  for (const e of pending.reverse()) {
    if (currentOwner() !== owner) return
    if (e.createdAt > through) continue
    try {
      try {
        await send(e)
      } catch (error) {
        if (!(error instanceof ApiFailure && error.code === 'recording_not_uploaded')) throw error
        const again = { ...e, storageKey: undefined }
        await saveAudio(again)
        if (owner === currentOwner()) await send(again)
      }
    } catch (error) {
      if (
        error instanceof ApiFailure &&
        [400, 403, 404, 413].includes(error.status) &&
        !['csrf_failed', 'account_changed'].includes(error.code)
      )
        await finishAudio(e)
      else return
    }
  }
}
let serial = Promise.resolve()
export function retryRecordings() {
  const owner = currentOwner()
  if (!owner) return
  const through = Date.now()
  return (serial = serial
    .then(async () =>
      navigator.locks
        ? await navigator.locks.request('vb-audio-' + owner, () => drain(owner, through))
        : drain(owner, through),
    )
    .catch(() => {}))
}
export async function uploadRecording(blob: Blob, meta: RecordingMeta, owner = currentOwner(), at = Date.now()) {
  if (!owner || owner !== currentOwner() || !blob.size) return
  const id = uuid()
  await saveAudio({
    kind: 'recording',
    studentId: owner,
    id,
    version: id,
    createdAt: at,
    state: 'pending',
    blob,
    meta,
    clientTs: new Date(at).toISOString(),
  })
  return retryRecordings()
}

if (typeof window !== 'undefined') {
  for (const event of ['online', 'focus']) window.addEventListener(event, () => void retryRecordings())
  useSession.subscribe((now, prev) => {
    if (now.student && prev.student?.id !== now.student.id) void retryRecordings()
  })
}
