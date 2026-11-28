import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getWordStateMatrix } from '../../mock/teacher'
import type { Pack } from '../../lib/content'
import { useTeacherBase } from '../data'
import { fmtDate, isPast, pct, WORD_STATUS, WORD_STATUS_ORDER } from '../format'
import type { WordGrid, WordState, WordStatus } from '../types'

interface Tip {
  row: number
  col: number
  x: number
  top: number
  bottom: number
  pinned: boolean
}

type SortKey = 'number' | 'mastery'

/** 学生 × 单词 status grid (spec 8.4 P1-2). */
export function WordGridView({ grid, pack, classId }: { grid: WordGrid; pack: Pack; classId: string }) {
  const base = useTeacherBase()
  const [tip, setTip] = useState<Tip | null>(null)
  const [sort, setSort] = useState<SortKey>('number')
  const details = useMemo(() => getWordStateMatrix(grid.rows.map((r) => r.studentId), pack), [grid, pack])
  const rows = useMemo(() => {
    const r = grid.rows.map((row, i) => ({ row, i }))
    if (sort === 'mastery') r.sort((a, b) => b.row.masteryRatio - a.row.masteryRatio)
    return r
  }, [grid, sort])

  useEffect(() => {
    if (!tip) return
    const close = () => setTip(null)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [tip])

  const show = (row: number, col: number, el: HTMLElement, pinned: boolean) => {
    const r = el.getBoundingClientRect()
    setTip({ row, col, x: r.left + r.width / 2, top: r.top, bottom: r.bottom, pinned })
  }

  if (grid.rows.length === 0) return <p className="px-5 py-8 text-center text-ink-soft">班级里还没有学生。</p>

  const counts = new Map<WordStatus, number>()
  for (const r of grid.rows) for (const c of r.cells) counts.set(c, (counts.get(c) ?? 0) + 1)

  return (
    <div onMouseLeave={() => tip && !tip.pinned && setTip(null)}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
        <Legend counts={counts} />
        <div className="flex items-center gap-1 text-sm" role="radiogroup" aria-label="排序">
          <span className="mr-1 text-ink-soft">排序</span>
          {(
            [
              ['number', '按学号'],
              ['mastery', '按掌握度'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={sort === k}
              onClick={() => setSort(k)}
              className={`min-h-11 rounded-xl border-2 px-3 font-display ${sort === k ? 'border-ink bg-sun' : 'border-ink/15 bg-white text-ink-soft'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto px-4 pb-5 pt-3">
        <table className="border-separate border-spacing-1">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-card" />
              {grid.words.map((w, j) => (
                <th key={w.wordId} scope="col" className={`w-11 min-w-11 rounded-lg px-0 pb-1 align-bottom font-normal ${tip?.col === j ? 'bg-sun/30' : ''}`}>
                  <div className="font-word text-[15px] font-bold leading-tight">{w.text}</div>
                  <div className="mt-0.5 max-w-11 truncate text-[10px] leading-tight text-ink-soft" title={w.zh}>
                    {w.zh}
                  </div>
                </th>
              ))}
              <th scope="col" className="pl-2 text-left align-bottom text-xs font-semibold text-ink-soft">
                掌握
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, i }) => (
              <tr key={row.studentId}>
                <th scope="row" className={`sticky left-0 z-10 rounded-lg bg-card pr-2 text-left font-normal ${tip?.row === i ? '!bg-sun/30' : ''}`}>
                  <Link to={`${base}/classes/${classId}/students/${row.studentId}`} className="block max-w-28 truncate font-display text-[15px] hover:underline">
                    {row.displayName}
                  </Link>
                </th>
                {row.cells.map((st, j) => {
                  const m = WORD_STATUS[st]
                  const active = tip?.row === i && tip.col === j
                  return (
                    <td key={j} className="p-0">
                      <button
                        type="button"
                        aria-label={`${row.displayName} · ${grid.words[j].text}：${m.label}`}
                        className={`flex h-10 w-11 items-center justify-center rounded-lg border-2 text-sm font-bold outline-none ${active ? 'border-ink' : 'border-ink/10'} focus-visible:border-ink`}
                        style={{ background: m.bg, color: m.fg }}
                        onMouseEnter={(e) => (!tip || !tip.pinned) && show(i, j, e.currentTarget, false)}
                        onFocus={(e) => show(i, j, e.currentTarget, false)}
                        onBlur={() => setTip(null)}
                        onClick={(e) => (active && tip?.pinned ? setTip(null) : show(i, j, e.currentTarget, true))}
                      >
                        <span aria-hidden>{m.glyph}</span>
                      </button>
                    </td>
                  )
                })}
                <td className="whitespace-nowrap pl-2 text-sm">
                  <span className="font-display text-base">{pct(row.masteryRatio)}</span>
                  <span className="ml-1 text-xs text-ink-soft">
                    {row.masteredCount}/{row.cells.length}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-card pr-2 pt-2 text-left text-xs font-semibold text-ink-soft">
                全班掌握
              </th>
              {grid.words.map((w) => (
                <td key={w.wordId} className="pt-2 text-center" title={`${w.masteredCount}/${grid.rows.length} 人已掌握`}>
                  <div className="mx-auto h-1.5 w-9 overflow-hidden rounded-full bg-[var(--status-not-started)]">
                    <div className="h-full" style={{ width: pct(w.masteryRatio), background: 'var(--status-mastered)' }} />
                  </div>
                  <div className={`mt-1 font-display text-sm ${w.masteryRatio < 0.3 ? 'text-[#b45309]' : ''}`}>{pct(w.masteryRatio)}</div>
                </td>
              ))}
              <td className="whitespace-nowrap pl-2 pt-2">
                <span className="font-display text-base">{pct(grid.classMasteryRatio)}</span>
                <span className="ml-1 text-xs text-ink-soft">总体</span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {tip && <CellTip tip={tip} grid={grid} details={details} />}
    </div>
  )
}

function Legend({ counts }: { counts: Map<WordStatus, number> }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {WORD_STATUS_ORDER.map((s) => {
        const m = WORD_STATUS[s]
        return (
          <li key={s} className="flex items-center gap-1.5">
            <span className="flex h-5 w-6 items-center justify-center rounded-md border-2 border-ink/10 text-[11px] font-bold" style={{ background: m.bg, color: m.fg }} aria-hidden>
              {m.glyph}
            </span>
            {m.label}
            <span className="text-xs text-ink-soft">{counts.get(s) ?? 0}</span>
          </li>
        )
      })}
    </ul>
  )
}

function CellTip({ tip, grid, details }: { tip: Tip; grid: WordGrid; details: Map<string, Map<string, WordState>> }) {
  const row = grid.rows[tip.row]
  const word = grid.words[tip.col]
  if (!row || !word) return null
  const st = details.get(row.studentId)?.get(word.wordId)
  const status = row.cells[tip.col]
  const m = WORD_STATUS[status]
  const below = tip.top < 150
  const next = st?.nextReviewAt
  const overdue = isPast(next)
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-50 w-56 rounded-xl border-2 border-ink bg-card px-3 py-2 text-sm shadow-[var(--shadow-pop)]"
      style={{ left: Math.min(Math.max(tip.x, 120), window.innerWidth - 120), top: below ? tip.bottom + 8 : tip.top - 8, transform: `translate(-50%, ${below ? '0' : '-100%'})` }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-display">{row.displayName}</span>
        <span className="font-word font-bold">{word.text}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="inline-block h-3 w-3 rounded-sm border border-ink/20" style={{ background: m.bg }} />
        {m.label}
        {st?.needsRelearn && <span className="text-xs text-ink-soft">· 复习答错，待重新学习</span>}
      </div>
      <div className="mt-1 text-xs text-ink-soft">
        {status === 'not_started'
          ? '还没有开始学这个词'
          : status === 'graduated'
            ? `已毕业${st?.graduatedAt ? `（${fmtDate(st.graduatedAt)}）` : ''}，不再自动复习`
            : next
              ? `下次复习：${fmtDate(next)}${overdue ? '（已逾期）' : ''}`
              : '下次复习：学完拼写后开始排期'}
      </div>
      {st && st.lapseCount > 0 && <div className="text-xs text-ink-soft">复习答错 {st.lapseCount} 次</div>}
    </div>
  )
}
