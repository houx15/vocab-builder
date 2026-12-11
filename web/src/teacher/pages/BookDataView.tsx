import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookProgressBar, masteredOf } from '../../components/BookProgress'
import { booksOf, useBookProgress, useContentIndex, useGroups, useStudents, useTeacherBase } from '../data'
import { fmtDate, fmtDateTime } from '../format'
import { Empty, inputCls, LoadError, PageHeader, Panel, Spinner, tdCls, thCls } from '../ui'
import { BookWordsDialog } from './BooksPanel'

/** Which 数据 view: 按册 by default; links to one unit (?unit=) open 按单元. */
export function dataView(params: URLSearchParams): 'book' | 'unit' {
  const v = params.get('view')
  if (v === 'book' || v === 'unit') return v
  return params.get('unit') ? 'unit' : 'book'
}

/** Tabs at the top of 数据: 按册 (decisions.md #75) and 按单元 (spec 8.4). */
export function DataViewTabs() {
  const [params, setParams] = useSearchParams()
  const view = dataView(params)
  const go = (v: 'book' | 'unit') => {
    const next = new URLSearchParams(params)
    next.set('view', v)
    setParams(next, { replace: true })
  }
  return (
    <div className="mb-3 flex gap-2" role="tablist" aria-label="数据视图">
      {(
        [
          ['book', '按册'],
          ['unit', '按单元'],
        ] as const
      ).map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => go(v)}
          className={`min-h-11 rounded-xl border-2 px-4 font-display ${view === v ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft hover:border-ink/40'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/**
 * 数据 · 按册: every student who has the book (optionally one group), one progress bar each
 * (`xx / xxx` mastered words), clicking it opens the student's word list for the book; plus the
 * latest graduation test score.
 */
export function BookDataView() {
  const base = useTeacherBase()
  const [params, setParams] = useSearchParams()
  const idxQ = useContentIndex()
  const books = booksOf(idxQ.data)
  const groups = useGroups().data?.items ?? []
  const students = useStudents().data?.items
  // default: the book most of the teacher's students have (not simply the first book)
  const popular = (() => {
    if (!students) return null
    const n = new Map<string, number>()
    for (const s of students) for (const b of s.books) n.set(b.bookId, (n.get(b.bookId) ?? 0) + 1)
    let best: string | null = null
    for (const b of books) if ((n.get(b.id) ?? 0) > (best ? (n.get(best) ?? 0) : 0)) best = b.id
    return best ?? books[0]?.id ?? null
  })()
  const bookId = params.get('book') ?? popular
  const groupId = params.get('group') || null
  const q = useBookProgress(bookId, groupId)
  const data = q.data && q.data.bookId === bookId ? q.data : null
  const [open, setOpen] = useState<{ studentId: string; name: string } | null>(null)

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    next.set('view', 'book')
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }

  const rows = data?.students ?? []
  const totalMastered = rows.reduce((n, r) => n + masteredOf(r.wordCounts), 0)

  return (
    <>
      <DataViewTabs />
      <PageHeader
        title="数据 · 按册"
        subtitle={data ? `开通了这一册的学生 · 数据更新于 ${fmtDateTime(data.generatedAt)}` : '选一册，查看开通了这一册的学生学得怎么样'}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm">
              <span className="whitespace-nowrap text-ink-soft">册</span>
              <select className={`${inputCls} !w-auto min-w-40`} value={bookId ?? ''} onChange={(e) => setParam('book', e.target.value)} aria-label="册">
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="whitespace-nowrap text-ink-soft">分组</span>
              <select className={`${inputCls} !w-auto min-w-36`} value={groupId ?? ''} onChange={(e) => setParam('group', e.target.value || null)}>
                <option value="">全部学生</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            {bookId && (
              <Link to={`${base}/print?book=${encodeURIComponent(bookId)}`} className="btn inline-flex items-center bg-white px-4 text-sm !border-2">
                打印词表
              </Link>
            )}
          </>
        }
      />
      {idxQ.error && <LoadError message={`单元目录加载失败：${idxQ.error}`} />}
      {q.error && !data ? (
        <LoadError message={q.error} />
      ) : !data ? (
        <Spinner />
      ) : (
        <Panel title={`${data.bookName} · ${data.wordCount} 个词${rows.length ? ` · 平均已掌握 ${Math.round(totalMastered / rows.length)} 个` : ''}`}>
          {rows.length === 0 ? (
            <Empty>
              还没有学生开通这一册。可以在「学生」页勾选学生后「开通…册」，或在「教材内容」里「开通给学生…」。
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead className="border-b-2 border-ink/10">
                  <tr>
                    <th className={thCls}>学生</th>
                    <th className={`${thCls} w-[55%]`}>单词（已掌握 / 全册）</th>
                    <th className={thCls}>毕业测试</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.studentId} className="border-b border-ink/5 last:border-0" data-student={r.studentNumber}>
                      <td className={tdCls}>
                        <Link to={`${base}/students/${r.studentId}`} className="font-display hover:underline">
                          {r.displayName}
                        </Link>
                        <span className="block text-xs text-ink-soft">{fmtDate(r.grantedAt)} 开通</span>
                      </td>
                      <td className={tdCls}>
                        <BookProgressBar counts={r.wordCounts} label={r.displayName} onClick={() => setOpen({ studentId: r.studentId, name: r.displayName })} />
                      </td>
                      <td className={tdCls}>
                        {r.latestTest ? (
                          <Link to={`${base}/tests/${r.latestTest.testId}`} className="hover:underline">
                            <b>{r.latestTest.percent}%</b> <span className="text-xs text-ink-soft">{fmtDate(r.latestTest.completedAt)}</span>
                          </Link>
                        ) : (
                          <span className="text-ink-soft">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      {open && bookId && <BookWordsDialog studentId={open.studentId} studentName={open.name} bookId={bookId} onClose={() => setOpen(null)} />}
    </>
  )
}
