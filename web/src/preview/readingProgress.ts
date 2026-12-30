import { useEffect, useRef, useState } from 'react'
import { api, call, type Schemas } from '../lib/api'
import { flushOutbox, listOutbox, savePosition } from '../lib/outbox'
import { markPendingHomeWatering } from '../lib/watering'
import { effectiveMood } from '../lib/sprout'
import { useSession } from '../lib/session'
import type { PreviewUnit } from './content'

export function taskSentences(unit: PreviewUnit) {
  const appendix = new Set(unit.words.filter(w => w.glossaryOnlyExample).map(w => w.exampleSentenceId))
  return unit.sections.filter(section => !section.title.startsWith('单元词汇表'))
    .flatMap(s => s.sentences).filter(s => !appendix.has(s.id))
}

// Use ordered sentence IDs, not a media hash. New audio should not reset a child's work.
// Compact indices keep even long units below the API's 8 KiB position limit.
export function readingKey(ids: string[]) {
  let hash = 2166136261
  for (const c of ids.join('\0')) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619)
  return ids.length + '-' + (hash >>> 0).toString(36)
}

// A newly appended dialogue has stable, reserved IDs. Hash the actual
// original sequence so that unrelated editions never share positions.
const isBubbleSentence = (id: string) => /-bubble\d+-s\d+(?:-line\d+)?$/.test(id)
export function readingEdition(ids: string[]) {
  const first = ids.findIndex(isBubbleSentence)
  const prefix = first > 0 && ids.slice(first).every(isBubbleSentence)
    ? readingKey(ids.slice(0, first)) : undefined
  return { key: readingKey(ids), total: ids.length, ...(prefix && {prefix}) }
}

export function bookTurnReading(unit: PreviewUnit, partIds: string[]) {
  const ids = taskSentences(unit).map(line => line.id)
  const read = ids.flatMap((id, i) => partIds.includes(id) ? [i] : [])
  if (read.length) return { ...readingEdition(ids), read }
}

type Reading = { prefix?: string; voiced?: number[]; marked?: number[]; silent?: number[]; key: string; read: number[]; total: number }
function valid(value: unknown, key: string, ids: string[]): value is Reading {
  const it = value as Reading | undefined
  if (!it || !Array.isArray(it.read)) return false
  if (it.key === key) return true
  // A page still open on the previous edition may receive a longer cursor.
  if (Number.isInteger(it.total) && it.total > ids.length && it.prefix === key) return true
  // Keep all original indices when reviewed dialogues were only appended.
  return Number.isInteger(it.total) && it.total > 0 && it.total < ids.length
    && it.key === readingKey(ids.slice(0, it.total))
    && it.read.every(i => Number.isInteger(i) && i >= 0 && i < it.total)
}
export function hasFinishedReading(value: unknown): boolean {
  const it = value as Reading | undefined
  return !!it && Number.isInteger(it.total) && it.total > 0 && Array.isArray(it.read)
    && new Set(it.read.filter(i => Number.isInteger(i) && i >= 0 && i < it.total)).size === it.total
}

const storageKey = (student: string, unit: string, taskId?: string | null) =>
  taskId ? `vb.reading.task.${student}.${taskId}.${unit}` : `vb.reading.${student}.${unit}`

export function readingState(student: string, unit: string, ids: string[], remote: unknown, taskId?: string | null) {
  const key = readingKey(ids)
  let local: unknown
  try { local = JSON.parse(localStorage.getItem(storageKey(student, unit, taskId)) ?? 'null') } catch { /* optional */ }
  const read = (item: unknown) => valid(item, key, ids)
    ? item.read.filter(i => Number.isInteger(i) && i >= 0 && i < ids.length) : []
  const server = new Set(read(remote))
  const all = new Set([...server, ...read(local)])
  const marks = (keyName: 'voiced' | 'marked') => new Set([remote, local]
    .flatMap(item => valid(item, key, ids) ? item[keyName] ?? [] : [])
    .filter(i => all.has(i)).map(i => ids[i]))
  const silent = [...all].filter(i => [remote, local].every(item =>
    !valid(item, key, ids) || !item.read.includes(i) || item.silent?.includes(i)))
  return {
    voiced: marks('voiced'), marked: marks('marked'),
    silent: new Set(silent.map(i => ids[i])),
    done: new Set([...all].map(i => ids[i])),
    synced: server.size === all.size,
    complete: !!ids.length && server.size === ids.length,
  }
}

export function useReadingProgress(unit: string | null, ids: string[], taskId?: string | null, auto = true, waterOnReturn = false) {
  const student = useSession(s => s.student?.id) ?? ''
  const [done, setDone] = useState(new Set<string>())
  const [marks, setMarks] = useState({ voiced: new Set<string>(), marked: new Set<string>() })
  const [saved, setSaved] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef(done)
  const completion = useRef<ReturnType<typeof save> | null>(null)
  const silent = useRef(new Set<string>())
  const key = readingKey(ids)
  const homeReady = useSession(s => !!s.home)
  const [revision, reload] = useState(0)
  useEffect(() => {
    if (!student || !unit || !ids.length) { setReady(true); return }
    let alive = true
    setReady(false)
    const restore = async () => {
      let remoteLoaded = false
      let remote: unknown
      if (taskId) {
        const board = await call(api.GET('/me/tasks')).catch(() => null)
        remoteLoaded = board !== null
        remote = board?.tasks
          .find(t => t.id === taskId)
          ?.recipients[0]?.items.find(it => it.unitId === unit && it.module === 'read')?.position?.reading
      } else {
        const home = useSession.getState().home
        remoteLoaded = home !== null
        remote = home?.units.find(u => u.unitId === unit)?.position?.reading
      }
      const state = readingState(student, unit, ids, remote, taskId)
      const entries = await listOutbox(student)
      let pending = false
      for (const e of entries) {
        if (e.kind !== 'progress' || e.unitId !== unit || (e.taskId ?? null) !== (taskId ?? null)) continue
        const r = e.body.position.reading
        if (!valid(r, key, ids)) continue
        for (const i of r.read) if (ids[i]) {
          if (!r.silent?.includes(i)) state.silent.delete(ids[i])
          else if (!state.done.has(ids[i])) state.silent.add(ids[i])
          state.done.add(ids[i])
        }
        for (const i of r.voiced ?? []) if (ids[i]) state.voiced.add(ids[i])
        for (const i of r.marked ?? []) if (ids[i]) state.marked.add(ids[i])
        pending ||= !!e.body.readingComplete
      }
      if (!alive) return
      completion.current = null
      latest.current = state.done
      silent.current = state.silent
      setMarks({ voiced: state.voiced, marked: state.marked })
      setDone(state.done)
      setSaved(state.complete)
      setReady(true)
      if (pending) setError('点读进度还没同步。')
      else if (state.complete) setError('')
      else if (auto && state.done.size === ids.length && remoteLoaded && !state.synced) void save(state.done, true, undefined, state)
    }
    void restore()
    function retry() {
      void flushOutbox(student).then(ok => { if (alive && ok) reload(n => n + 1) })
    }
    window.addEventListener('online', retry)
    return () => { alive = false; window.removeEventListener('online', retry) }
  }, [student, unit, taskId, key, homeReady, revision])

  async function save(next: Set<string>, finish: boolean, playedTurn?: Schemas['PlayedTurn'], current = marks) {
    if (!unit || !student || !ids.length) return
    const indices = (parts: Set<string>) => ids.flatMap((id, i) => parts.has(id) ? [i] : [])
    const reading = { ...readingEdition(ids), read: indices(next), silent: indices(silent.current), voiced: indices(current.voiced), marked: indices(current.marked) }
    const delivery = savePosition(student, unit, {
      taskId: taskId ?? undefined, playedTurn, clientTs: new Date().toISOString(), position: { reading },
      completed: false, readingComplete: finish, timeSpentDeltaMs: 0, // Measured by the activity clock.
    })
    try { localStorage.setItem(storageKey(student, unit, taskId), JSON.stringify(reading)) } catch { /* outbox owns delivery */ }
    const result = await delivery
    if (latest.current === next) {
      setError(result.error?.message ?? (result.confirmed || result.volatile ? '' : '点读进度还没同步。'))
      if (finish) setSaved(!!result.confirmed)
    }
    return result
  }
  function markDone(parts: string[], withoutAudio = false, turn?: { total: number; page?: number }) {
    if (parts.some(id => !ids.includes(id))) return
    const next = new Set([...latest.current, ...parts])
    const played = !withoutAudio ? { id: parts[0], total: turn?.total ?? ids.length, page: turn?.page } : undefined
    const upgraded = played && parts.some(id => silent.current.has(id))
    if (played) parts.forEach(id => silent.current.delete(id))
    if (next.size === latest.current.size) {
      // A previously silent turn may eventually play. Never turn a replay into a second completion.
      if (upgraded) {
        latest.current = next
        setDone(next)
        void save(next, false, played)
      }
      return
    }
    if (withoutAudio) parts.forEach(id => { if (!latest.current.has(id)) silent.current.add(id) })
    latest.current = next
    setDone(next)
    if (auto && next.size === ids.length) {
      completion.current = save(next, true, played)
      // Only an actual last turn can trigger the home animation. Restore/replay never does.
      if (waterOnReturn && unit && student) {
        const garden = useSession.getState().garden
        const prevMood = garden ? effectiveMood(garden) : 'well'
        void completion.current.then(result => {
          if (!result || result.error || (!result.confirmed && result.volatile)) return
          markPendingHomeWatering(student, { eventKey: `read:${unit}:${taskId ?? 'self'}`, prevMood, gained: 0 })
        })
      }
    }
    else void save(next, false, played)
  }
  function aloud(id: string, total: number, voiceMs?: number) {
    if (!latest.current.has(id)) return
    const next = voiceMs ? { ...marks, voiced: new Set(marks.voiced).add(id) }
      : { ...marks, marked: new Set(marks.marked).add(id) }
    setMarks(next)
    void save(latest.current, false, { id, total, ...(voiceMs ? { voiceMs } : { selfReported: true }) }, next)
  }
  const mark = (id: string) => !done.has(id) ? undefined : marks.voiced.has(id) ? 'voice' as const : marks.marked.has(id) ? 'manual' as const : undefined
  return { done, mark, markDone, aloud, ready, saved, error, silent: silent.current,
    restart: () => { completion.current = null; latest.current = new Set(); silent.current = new Set(); setDone(latest.current); setSaved(false) },
    finish: async () => {
      const result = await completion.current
      if (result && !result.error && (result.confirmed || !result.volatile)) return result
      return save(latest.current, true)
    },
    retry: () => void flushOutbox(student).then(ok => { if (ok) reload(n => n + 1) }) }
}
