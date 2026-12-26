import { useEffect, useMemo, useState } from 'react'
import type { components } from '../gen/api'
import { assetUrl, loadPack, type Pack } from '../lib/content'
import { JoinedWord } from './Block'

type WordStatus = components['schemas']['WordStatus']
type BookWordStates = components['schemas']['BookWordStates']

/** Status names and colours for the word list (graduated shows as mastered, spec 7.1). */
export const LIST_STATUS: Record<WordStatus, { label: string; bg: string; fg: string }> = {
  not_started: { label: '未学', bg: 'var(--status-not-started)', fg: 'var(--ink-soft)' },
  learning: { label: '巩固中', bg: 'var(--status-learning)', fg: 'var(--ink)' },
  mastered: { label: '已掌握', bg: 'var(--status-mastered)', fg: '#fff' },
  graduated: { label: '已掌握', bg: 'var(--status-graduated)', fg: '#fff' },
  dormant: { label: '需加强', bg: 'var(--status-dormant)', fg: 'var(--ink)' },
}

type Filter = 'all' | 'not_started' | 'learning' | 'mastered' | 'dormant'
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'not_started', label: '未学' },
  { id: 'learning', label: '巩固中' },
  { id: 'mastered', label: '已掌握' },
  { id: 'dormant', label: '需加强' },
]

const matches = (f: Filter, s: WordStatus) => f === 'all' || f === s || (f === 'mastered' && s === 'graduated')

/**
 * A whole book's words with each word's status, grouped by unit (decisions.md #75): what the
 * progress bar opens. `data` comes from the book word-states endpoint (teacher or student).
 */
export function BookWordList({ data, unitTitles, kid = false }: { data: BookWordStates; unitTitles?: Record<string, string>; kid?: boolean }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [packs, setPacks] = useState<Record<string, Pack>>({})
  const unitIds = useMemo(() => [...new Set(data.items.map((w) => w.unitId))], [data])

  useEffect(() => {
    let live = true
    Promise.all(unitIds.map((id) => loadPack(id).then((p) => [id, p] as const))).then(
      (rows) => live && setPacks(Object.fromEntries(rows)),
      () => {
        /* the list still shows ids and statuses */
      },
    )
    return () => {
      live = false
    }
  }, [unitIds])

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: data.items.length, not_started: 0, learning: 0, mastered: 0, dormant: 0 }
    for (const w of data.items) for (const f of FILTERS) if (f.id !== 'all' && matches(f.id, w.status)) c[f.id]++
    return c
  }, [data])

  return (
    <div data-testid="book-word-list">
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="按状态筛选">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-full border-2 px-3 py-1 font-display text-sm ${filter === f.id ? 'border-ink bg-sun/40' : 'border-ink/15 bg-white'}`}
          >
            {f.label} {counts[f.id]}
          </button>
        ))}
      </div>
      {unitIds.map((uid) => {
        const words = data.items.filter((w) => w.unitId === uid && matches(filter, w.status))
        if (words.length === 0) return null
        const pack = packs[uid]
        return (
          <section key={uid} className="mb-4">
            <h3 className="mb-2 font-display text-base font-semibold">{unitTitles?.[uid] ?? pack?.unit.title ?? uid}</h3>
            <ul className={`grid gap-2 ${kid ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
              {words.map((ws) => {
                const w = pack?.words.find((x) => x.id === ws.wordId)
                const st = LIST_STATUS[ws.status]
                return (
                  <li key={ws.wordId} className="flex items-center gap-3 rounded-2xl border-2 border-ink/10 bg-white px-3 py-2" data-word-id={ws.wordId} data-status={ws.status}>
                    {w?.image ? <img src={assetUrl(w.image)} alt="" className="h-10 w-10 shrink-0 object-contain" /> : <span className="h-10 w-10 shrink-0" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{w ? <JoinedWord word={w} size="sm" /> : ws.wordId}</span>
                      {w && <span className="block truncate text-sm text-ink-soft">{w.zh}</span>}
                    </span>
                    <span className="shrink-0 rounded-full border-2 border-ink/15 px-2.5 py-0.5 font-display text-sm" style={{ background: st.bg, color: st.fg }}>
                      {st.label}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      {data.items.filter((w) => matches(filter, w.status)).length === 0 && <p className="py-6 text-center text-ink-soft">没有这样的词。</p>}
    </div>
  )
}
