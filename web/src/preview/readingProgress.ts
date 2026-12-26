import { useRef, useState } from 'react'
import { api, call } from '../lib/api'
import { recordReading } from '../lib/readings'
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

type Reading = { key: string; read: number[]; total: number }
function valid(value: unknown, key: string): value is Reading {
  const it = value as Reading | undefined
  return it?.key === key && Array.isArray(it.read)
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
  const read = (item: unknown) => valid(item, key)
    ? item.read.filter(i => Number.isInteger(i) && i >= 0 && i < ids.length) : []
  // A task is its own round (Codex 3): ignore earlier self-study remote completion when taskId is set
  // so a unit read before the task was assigned opens fresh and submits a new receipt once all sentences are heard.
  const server = taskId ? new Set<number>() : new Set(read(remote))
  const all = new Set([...server, ...read(local)])
  return {
    done: new Set([...all].map(i => ids[i])),
    synced: taskId ? true : server.size === all.size,
    complete: !!ids.length && (taskId ? all.size === ids.length : server.size === ids.length),
  }
}

// Reader is keyed by account, book, unit (and optional taskId round), and mounts only after /me/home has loaded.
export function useReadingProgress(unit: string | null, ids: string[], taskId?: string | null) {
  const student = useSession(s => s.student?.id) ?? ''
  const [initial] = useState(() => readingState(student, unit ?? '', ids,
    useSession.getState().home?.units.find(u => u.unitId === unit)?.position?.reading, taskId))
  const [done, setDone] = useState(initial.done)
  const [saved, setSaved] = useState(initial.complete)
  const [error, setError] = useState(initial.synced ? '' : '上次跟读还没同步。')
  const latest = useRef(initial.done)
  const queue = useRef(Promise.resolve())
  const [opened] = useState(() => Date.now())
  const started = useRef(opened)
  function save(next: Set<string>) {
    if (!unit || !student || !ids.length) return
    const reading = { key: readingKey(ids), total: ids.length, read: ids.flatMap((id, i) => next.has(id) ? [i] : []) }
    try { localStorage.setItem(storageKey(student, unit, taskId), JSON.stringify(reading)) } catch { /* server still works */ }
    const clientTs = new Date().toISOString()
    const elapsed = Math.max(0, Math.min(Date.now() - started.current, 300000))
    started.current = Date.now()
    setError('')
    queue.current = queue.current.then(async () => {
      const state = useSession.getState()
      if (state.student?.id !== student) return
      const doneAll = next.size === ids.length
      const prevReading = state.home?.units.find(u => u.unitId === unit)?.position?.reading
      const position = state.home?.units.find(u => u.unitId === unit)?.position
      const nextReading = taskId && hasFinishedReading(prevReading) && !doneAll ? prevReading : reading
      if (!taskId || doneAll || !hasFinishedReading(prevReading)) {
        const result = await call(api.PUT('/me/units/{unitId}/progress', {
          params: { path: { unitId: unit } },
          body: { clientTs, position: { ...position, reading: nextReading }, timeSpentDeltaMs: elapsed, completed: false },
        }))
        if (useSession.getState().student?.id !== student) return
        const stored = result.position?.reading
        if (!taskId && (!valid(stored, reading.key) || !reading.read.every(i => stored.read.includes(i)))) throw new Error()
        useSession.setState(s => s.home ? {
          home: { ...s.home, units: s.home.units.map(u => u.unitId === unit ? { ...u, ...result } : u) },
        } : {})
      }
      if (latest.current === next) {
        setError('')
        setSaved(doneAll)
        if (doneAll) void recordReading(unit)
      }
    }).catch(() => {
      if (latest.current === next) setError('跟读进度还没同步。')
    })
  }
  function markDone(parts: string[]) {
    if (parts.some(id => !ids.includes(id))) return
    const next = new Set([...latest.current, ...parts])
    if (next.size === latest.current.size) return
    latest.current = next
    setDone(next)
    save(next)
  }
  return { done, markDone, ready: true, saved, error, retry: () => save(latest.current) }
}
