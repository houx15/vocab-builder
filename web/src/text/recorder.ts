import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '../lib/session'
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
  const mrRef = useRef<MediaRecorder | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const generation = useRef(0)
  const playback = useRef<string | null>(null)

  useEffect(() => {
    const release = () => {
      generation.current++
      clearTimeout(timer.current)
      const mr = mrRef.current
      if (mr) {
        mr.onstop = null
        if (mr.state === 'recording') mr.stop()
        mr.stream.getTracks().forEach((t) => t.stop())
        mrRef.current = null
      }
      stopRecordingPlayback()
      if (playback.current) URL.revokeObjectURL(playback.current)
      playback.current = null
    }
    const unsubscribe = useSession.subscribe((now, prev) => {
      if (now.student?.id !== prev.student?.id) release()
    })
    return () => {
      unsubscribe()
      release()
    }
  }, [])

  /** Starts recording; `onRecorded` fires with the object URL when stopped (manually or after maxMs). */
  const start = useCallback(
    async (sentenceId: string, onRecorded: (url: string) => void, meta?: Omit<RecordingMeta, 'sentenceId' | 'durationMs'>): Promise<boolean> => {
      if (!micSupported()) {
        setStatus('unsupported')
        return false
      }
      if (mrRef.current) return false
      const request = ++generation.current
      stopAudio()
      stopRecordingPlayback()
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch {
        if (request === generation.current) setStatus('denied')
        return false
      }
      // The permission dialog can outlive this exercise or even the student's session.
      const releaseTracks = () => stream.getTracks().forEach((t) => t.stop())
      if (request !== generation.current) {
        releaseTracks()
        return false
      }
      let mr: MediaRecorder
      try {
        mr = new MediaRecorder(stream)
        mr.start()
      } catch {
        releaseTracks()
        setStatus('unsupported')
        return false
      }
      const chunks: Blob[] = []
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }
      mr.onstop = () => {
        if (request !== generation.current) return
        clearTimeout(timer.current)
        mrRef.current = null
        releaseTracks()
        const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' })
        const url = URL.createObjectURL(blob)
        if (playback.current) URL.revokeObjectURL(playback.current)
        playback.current = url
        // keep the teacher's copy (spec 8.4); local playback uses the object URL right away
        if (meta && blob.size > 0) uploadRecording(blob, { ...meta, sentenceId, durationMs: Math.round(performance.now() - startedAt) })
        setStatus('idle')
        onRecorded(url)
      }
      mrRef.current = mr
      const startedAt = performance.now()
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
