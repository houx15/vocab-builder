import { useCallback, useEffect, useRef, useState } from 'react'
import { stopAudio } from '../lib/audio'
import { uploadRecording, type RecordingMeta } from '../lib/recordings'

export type MicStatus = 'idle' | 'recording' | 'denied' | 'unsupported'

/**
 * getUserMedia only exists in secure contexts (https or localhost); a plain-http LAN test
 * deployment has `navigator.mediaDevices === undefined`. Spec 5.3: fall back to listen-only.
 */
export function micSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  )
}

/**
 * Kid's read-aloud recordings: object URLs for instant playback here, and uploaded to the
 * server (signed URL) so teachers can replay them in 学生详情 (spec 8.4).
 */
const recordings = new Map<string, string>()
export const recordingFor = (sentenceId: string) => recordings.get(sentenceId) ?? null

let currentEl: HTMLAudioElement | null = null

/** Play a blob/object URL through a plain <audio> element (Howler needs a known format). */
export function playRecording(url: string): Promise<void> {
  stopAudio()
  currentEl?.pause()
  const el = new Audio(url)
  currentEl = el
  return new Promise((resolve) => {
    const done = () => resolve()
    el.onended = done
    el.onerror = done
    el.onpause = done
    el.play().catch(done)
  })
}

export function stopRecordingPlayback(): void {
  currentEl?.pause()
  currentEl = null
}

export function useMicRecorder(maxMs = 10000) {
  const [status, setStatus] = useState<MicStatus>(() => (micSupported() ? 'idle' : 'unsupported'))
  const streamRef = useRef<MediaStream | null>(null)
  const mrRef = useRef<MediaRecorder | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      const mr = mrRef.current
      if (mr && mr.state === 'recording') {
        mr.onstop = null
        mr.stop()
      }
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      stopRecordingPlayback()
    },
    [],
  )

  /** Starts recording; `onRecorded` fires with the object URL when stopped (manually or after maxMs). */
  const start = useCallback(
    async (sentenceId: string, onRecorded: (url: string) => void, meta?: Omit<RecordingMeta, 'sentenceId' | 'durationMs'>): Promise<boolean> => {
      if (!micSupported()) {
        setStatus('unsupported')
        return false
      }
      stopAudio()
      stopRecordingPlayback()
      let stream = streamRef.current
      if (!stream) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          streamRef.current = stream
        } catch {
          setStatus('denied')
          return false
        }
      }
      let mr: MediaRecorder
      try {
        mr = new MediaRecorder(stream)
      } catch {
        setStatus('unsupported')
        return false
      }
      const chunks: Blob[] = []
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }
      mr.onstop = () => {
        clearTimeout(timer.current)
        const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' })
        const url = URL.createObjectURL(blob)
        const old = recordings.get(sentenceId)
        if (old) URL.revokeObjectURL(old)
        recordings.set(sentenceId, url)
        // keep the teacher's copy (spec 8.4); local playback uses the object URL right away
        if (meta && blob.size > 0) uploadRecording(blob, { ...meta, sentenceId, durationMs: Math.round(performance.now() - startedAt) })
        setStatus('idle')
        onRecorded(url)
      }
      mrRef.current = mr
      const startedAt = performance.now()
      mr.start()
      setStatus('recording')
      timer.current = setTimeout(() => {
        if (mr.state === 'recording') mr.stop()
      }, maxMs)
      return true
    },
    [maxMs],
  )

  const stop = useCallback(() => {
    const mr = mrRef.current
    if (mr && mr.state === 'recording') mr.stop()
  }, [])

  return { status, start, stop }
}
