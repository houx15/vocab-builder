import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import type { Schemas } from './api'
import { useSession } from './session'
import { enqueueStudyTime } from './outbox'

type Part = Schemas['StudySlice']['part']
export function studyPart(path: string): Part | undefined {
  if (/^\/unit\/[^/]+$/.test(path)) return 'learn'
  if (/^\/read\/[^/]+$|^\/books\/[^/]+\/preview$/.test(path)) return 'read'
  if (/^\/dictation\/(?!sheet$)[^/]+$/.test(path)) return 'dictate'
  if (path === '/review') return 'review'
  if (/^\/test\/[^/]+$/.test(path)) return 'test'
}

// A gesture opens a short activity window. Sleep, background time and a
// suspended event loop never get reconstructed as a long study session.
export function observeActivity(record: (start: number, end: number) => void) {
  let start = 0
  let until = 0
  function flush() {
    const now = Date.now()
    const end = Math.min(now, until)
    if (start && start < end && now - start <= 20_000) record(start, end)
    start = 0
    if (now < until && document.visibilityState === 'visible') start = now
  }
  function stop() {
    flush()
    start = until = 0
  }
  function active() {
    if (document.visibilityState !== 'visible') return
    const now = Date.now()
    if (now >= until || now < start) {
      flush()
      start = now
    }
    until = now + 30_000
  }
  const events = ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart', 'playing']
  for (const name of events) document.addEventListener(name, active, true)
  document.addEventListener('visibilitychange', stop)
  window.addEventListener('pagehide', stop)
  const timer = window.setInterval(flush, 10_000)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', stop)
    window.removeEventListener('pagehide', stop)
    for (const name of events) document.removeEventListener(name, active, true)
    stop()
  }
}

export function useStudyTime() {
  const { pathname, search } = useLocation()
  const pupil = useSession(s => s.student?.id)
  useEffect(() => {
    const part = studyPart(pathname)
    if (!pupil || !part) return
    const taskId = new URLSearchParams(search).get('task') || undefined
    return observeActivity((start, end) => {
      void enqueueStudyTime(pupil, { taskId, part, start: new Date(start).toISOString(), end: new Date(end).toISOString() })
    })
  }, [pupil, pathname, search])
}
