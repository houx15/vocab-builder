import { useEffect, useRef, useState } from 'react'
import { assetUrl, loadPack } from '../lib/content'
import { loadPreview } from '../preview/content'
import { matchingUnit } from '../preview/intro'
import { readingTurns } from '../preview/readingTurns'
import { taskSentences } from '../preview/readingProgress'
import { hasTextbookPreview } from '../preview/available'
import { Icon } from '../components/Icon'
import { useRecordings } from './data'
import { fmtDateTime } from './format'
import type { Recording } from './types'

interface Line {
  text: string
  original: string
  take?: Recording
}
export function scopeOf(r: Recording) {
  return /^(?:page|unit|lesson):([^:]*)/.exec(r.textId)?.[1] ?? ''
}

async function linesFor(unit: string, task: string, items: Recording[], signal: AbortSignal) {
  const pack = await loadPack(unit, { signal })
  const latest = new Map<string, Recording>()
  for (const r of items) {
    if (r.unitId !== unit || scopeOf(r) !== task) continue
    const key = r.textId + '/' + r.sentenceId
    if (!latest.has(key)) latest.set(key, r)
  }
  const lines: Line[] = []
  function take(text: string, id: string) {
    const key = text + '/' + id
    const r = latest.get(key)
    latest.delete(key)
    return r
  }
  const book = pack.book.id
  if (hasTextbookPreview(book)) {
    const edition = await loadPreview(book, signal)
    const section = matchingUnit(edition.book, book, unit, pack.unit.title)
    if (section) {
      const core = taskSentences(section)
      const all = section.sections.flatMap((s) => s.sentences)
      const turns = readingTurns(
        !task && all.some((s) => latest.has('page:/' + s.id) && !core.includes(s)) ? all : core,
      )
      // Glossary labels can overlap the dialogue. Show the passage first
      // while preserving both the printed page order and each speaker turn.
      const labels = new Set(section.sections.filter(s => s.kind === 'labels').flatMap(s => s.sentences.map(t => t.id)))
      turns.sort((a, b) => a.pdfPage - b.pdfPage || Number(labels.has(a.id)) - Number(labels.has(b.id)))
      for (const t of turns)
        lines.push({ text: t.text, original: edition.base + t.audio, take: take('page:' + task, t.id) })
    }
  }
  const textLines = pack.texts.flatMap((t) =>
    t.sentences.map((s) => ({
      text: s.text,
      original: assetUrl(s.audio),
      take: take(task ? 'lesson:' + task + ':' + t.id : t.id, s.id) ?? take('unit:' + task, t.id + ':' + s.id),
    })),
  )
  if (!lines.length || textLines.some((l) => l.take)) lines.push(...textLines)
  if (!lines.length)
    for (const w of pack.words)
      lines.push({ text: w.text, original: assetUrl(w.audio), take: take('unit:' + task, w.id) })
  for (const r of latest.values()) lines.push({ text: '此前录音', original: '', take: r })
  return lines
}

export function ReadingAudio({ studentId, unit, task = '' }: { studentId: string; unit: string; task?: string }) {
  const q = useRecordings(studentId, unit)
  if (q.error) return <span role="alert">录音暂不可用</span>
  if (!q.data) return null
  return <RecordingLines studentId={studentId} unit={unit} task={task} items={q.data.items} />
}

export function RecordingLines({
  studentId,
  unit,
  task = '',
  items,
}: {
  studentId: string
  unit: string
  task?: string
  items: Recording[]
}) {
  const [lines, setLines] = useState<Line[]>([])
  const [expanded, setExpanded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState('')
  const player = useRef<HTMLAudioElement>(null)
  const generation = useRef(0)
  useEffect(() => {
    const ac = new AbortController()
    const el = player.current
    void linesFor(unit, task, items, ac.signal)
      .then((rows) => {
        if (!ac.signal.aborted) setLines(rows)
      })
      .catch(() => {
        if (!ac.signal.aborted) setFailed(true)
      })
    return () => {
      ac.abort()
      generation.current++
      el?.pause()
    }
  }, [unit, task, items])
  function play(key: string, rows: Line[], original = false) {
    if (!player.current) return
    const el = player.current
    const token = ++generation.current
    el.pause()
    setFailed(false)
    if (playing === key) {
      setPlaying('')
      return
    }
    setPlaying(key)
    let i = 0
    const error = () => {
      if (token === generation.current) {
        setPlaying('')
        setFailed(true)
      }
    }
    async function next() {
      if (token !== generation.current) return
      const row = rows[i++]
      if (!row) {
        setPlaying('')
        return
      }
      let r = row.take
      if (!original && r?.playUrlExpiresAt && Date.parse(r.playUrlExpiresAt) < Date.now() + 5000) {
        const { api, call } = await import('../lib/api')
        const fresh = await call(
          api.GET('/students/{studentId}/recordings', {
            params: { path: { studentId }, query: { unitId: unit } },
          }),
        )
        r = fresh.items.find((a) => a.id === r?.id)
      }
      if (token !== generation.current) return
      const url = original ? row.original : r?.playUrl
      if (!url) return error()
      el.src = url
      el.onended = () => void next().catch(error)
      el.onerror = error
      await el.play()
    }
    void next().catch(error)
  }
  const recorded = lines.filter((l) => l.take)
  return (
    <div className="mt-2 w-full text-sm">
      <audio ref={player} preload="none" />
      <div className="flex items-center justify-between font-bold text-[#315648]">
        <span>跟读录音 {lines.length ? recorded.length + '/' + lines.length : ''}</span>
        {!!recorded.length && (
          <button className="rounded-full bg-[#e5f1d9] px-4 py-2" onClick={() => play('all', recorded)}>
            {playing === 'all' ? '停止' : '全部播放'}
          </button>
        )}
      </div>
      {failed && <span role="alert">录音暂不可用</span>}
      {(expanded ? lines : lines.slice(0, 5)).map((line, i) => (
        <div key={i} className="flex min-h-11 flex-wrap items-center gap-2 border-b border-[#edf1e9]">
          <span className="text-ink-soft">{i + 1}</span>
          <span className="min-w-32 flex-1 text-base font-semibold" lang="en">
            {line.text}
          </span>
          {line.take ? (
            <>
              <time className="text-xs text-ink-soft">{fmtDateTime(line.take.clientTs)}</time>
              <button
                className="inline-flex min-h-11 items-center gap-1 font-bold text-[#315648]"
                onClick={() => play('r' + i, [line])}
              >
                <Icon name="headphones" size={16} />
                {playing === 'r' + i ? '停止' : '跟读'}
              </button>
            </>
          ) : (
            <span className="text-ink-soft">未录音</span>
          )}
          {line.original && (
            <button
              className="inline-flex min-h-11 items-center gap-1 px-2"
              onClick={() => play('o' + i, [line], true)}
            >
              <Icon name="ear" size={16} />
              {playing === 'o' + i ? '停止' : '原音'}
            </button>
          )}
        </div>
      ))}
      {lines.length > 5 && (
        <button className="py-2 font-bold text-[#315648]" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '展开全部 ' + lines.length + ' 句'}
        </button>
      )}
    </div>
  )
}
