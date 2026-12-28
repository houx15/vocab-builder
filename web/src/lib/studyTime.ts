import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import type { Schemas } from './api'
import { useSession } from './session'
import { enqueueStudyTime, flushOutbox } from './outbox'

type Part = Schemas['StudySlice']['part']
export function studyPart(path: string): Part | undefined {
  if (/^\/unit\/[^/]+$/.test(path)) return 'learn'
  if (path === '/preview') return 'read'
  if (/^\/read\/[^/]+$|^\/books\/[^/]+\/preview$/.test(path)) return 'read'
  if (/^\/dictation\/(?!sheet$)[^/]+$/.test(path)) return 'dictate'
  if (path === '/review') return 'review'
  if (/^\/test\/[^/]+$/.test(path)) return 'test'
}

// Consecutive interactions confirm the intervening reading/thinking time.
// Without a next interaction only the first two seconds are credited.
export function observeActivity(record: (start: number, end: number) => void, drain?: () => void) {
  let cursor = -1
  let last = -1
  let pulse = performance.now()
  let origin = Date.now() - pulse
  function commit(end: number) {
    if (cursor < 0 || end <= cursor) return
    const a = Math.round(origin + cursor)
    const b = Math.round(origin + end)
    if (b > a) record(a, b)
    cursor = end
  }
  function active() {
    if (document.visibilityState !== 'visible') return
    const now = performance.now()
    detectSleep(now)
    if (last >= 0 && now - last <= 15_000) {
      if (now - cursor >= 2000) commit(now)
    } else {
      commit(last + 2000)
      cursor = now
    }
    last = now
  }
  function detectSleep(now: number) {
    // Some mobile browsers suspend JS without first hiding the document.
    if (now - pulse > 4500) {
      commit(Math.min(pulse, last + 2000))
      cursor = last = -1
    }
    // The monotonic clock can pause overnight. Date resumed slices from
    // wall time again, while always measuring their length monotonically.
    if (cursor < 0 || Math.abs(Date.now() - (origin + now)) > 4500) origin = Date.now() - now
    pulse = now
  }
  function flush() {
    detectSleep(performance.now())
    if (last >= 0) commit(Math.min(performance.now(), last + 2000))
  }
  function stop() {
    flush()
    cursor = last = -1
    drain?.()
  }
  const events = ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart', 'playing', 'study-voice', 'study-audio']
  function playback(e: Event) {
    if (e.target instanceof HTMLMediaElement && !e.target.paused && !e.target.seeking) active()
  }
  document.addEventListener('timeupdate', playback, true)
  for (const name of events) document.addEventListener(name, active, true)
  const boundaries = ['visibilitychange', 'freeze', 'resume', 'study-finish']
  for (const event of boundaries) document.addEventListener(event, stop)
  window.addEventListener('pagehide', stop)
  const timer = window.setInterval(flush, 2000)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('timeupdate', playback, true)
    for (const event of boundaries) document.removeEventListener(event, stop)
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
    const params = new URLSearchParams(search)
    const taskId = params.get('task') || undefined
    let unitId = params.get('unit') || pathname.match(/^\/(?:unit|read|dictation)\/([^/]+)$/)?.[1]
    let lastWrite: Promise<void> | undefined
    const startClock = () => observeActivity((start, end) => {
      lastWrite = enqueueStudyTime(pupil, { taskId, unitId, part, start: new Date(start).toISOString(), end: new Date(end).toISOString() })
    }, () => { void lastWrite?.then(() => flushOutbox(pupil)) })
    let stop = startClock()
    if (part !== 'read' || unitId || taskId) return stop
    function select(e: Event) {
      const next = (e as CustomEvent<string | undefined>).detail
      if (unitId === next) return
      stop()
      unitId = next
      stop = startClock()
    }
    document.addEventListener('study-unit', select)
    return () => { document.removeEventListener('study-unit', select); stop() }
  }, [pupil, pathname, search])
}
