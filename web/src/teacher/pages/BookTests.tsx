import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { booksOf, createBookTest, useAction, useBookTest, useBookTests, useContentIndex, useGroups, useStudents, useTeacherBase } from '../data'
import { fmtDate, fmtDateTime, fmtDuration, isPast, todayInputValue, zhLabel } from '../format'
import type { BookTestStatus } from '../types'
import { Empty, Field, inputCls, LoadError, Modal, Notice, PageHeader, Panel, Spinner, StackBar, TButton, tdCls, thCls } from '../ui'

/**
 * 毕业测试 (decisions.md #75): a fixed sample of 30–50 words of a whole book, the same words for
 * every student it is given to, taken as a typed 听写. Measurement only: it never changes the
 * students' word states or reviews.
 */

const STATUS: Record<BookTestStatus, string> = { not_started: '未开始', in_progress: '进行中', completed: '已完成' }

export function CreateBookTestDialog({ initialBookId, onClose, onDone }: { initialBookId?: string; onClose: () => void; onDone: (msg: string) => void }) {
  const idx = useContentIndex().data
  const students = useStudents().data?.items
  const groups = useGroups().data?.items ?? []
  const books = booksOf(idx)
  const { busy, error, run } = useAction()
  const [bookPick, setBookPick] = useState(initialBookId ?? '')
  const bookId = bookPick || books[0]?.id || ''
  const book = books.find((b) => b.id === bookId)
  const bookWords = (idx?.units ?? []).filter((u) => u.book.id === bookId).reduce((n, u) => n + u.wordCount, 0)
  const [size, setSize] = useState(40)
  const [due, setDue] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const has = (s: { books: { bookId: string }[] }) => s.books.some((b) => b.bookId === bookId)
  const eligible = (students ?? []).filter(has)
  const chosen = [...sel].filter((id) => eligible.some((s) => s.id === id))
  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))
  const add = (ids: string[]) => setSel((s) => new Set([...s, ...ids.filter((id) => eligible.some((e) => e.id === id))]))

  const publish = async () => {
    if (!book || chosen.length === 0 || busy) return
    const dueAt = due ? new Date(`${due}T23:59:00`).toISOString() : null
    const r = await run(() => createBookTest({ bookId, studentIds: chosen, size, dueAt }))
    if (r) onDone(`已给 ${chosen.length} 名学生布置《${book.name}》毕业测试（${r.wordCount} 个词，所有人同一组词）。`)
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="布置毕业测试"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={!book || chosen.length === 0 || busy} onClick={() => void publish()}>
            {busy ? '布置中…' : chosen.length ? `布置给 ${chosen.length} 名学生` : '请选择学生'}
          </TButton>
        </>
      }
    >
      {!idx || !students ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <Notice>
            从整册的各个单元平均抽词，每个单元至少一个（复习单元的词和前面的单元重复，同一个词只出一次），所有学生同一组词。孩子听读音、看图和中文，自己打出单词（不显示拼写和提示）。测试只用来看学得怎么样，<b>不影响</b>单词掌握状态和复习安排。
          </Notice>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="册">
              {(id) => (
                <select
                  id={id}
                  className={inputCls}
                  value={bookId}
                  onChange={(e) => {
                    setBookPick(e.target.value)
                    setSel(new Set())
                  }}
                >
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="词数" hint={bookWords < size ? `这一册只有 ${bookWords} 个词，会全部测试` : `这一册共 ${bookWords} 个词`}>
              {(id) => (
                <select id={id} className={inputCls} value={size} onChange={(e) => setSize(Number(e.target.value))}>
                  {[30, 35, 40, 45, 50].map((n) => (
                    <option key={n} value={n}>
                      {n} 个词
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="截止日期（可选）">
              {(id) => <input id={id} type="date" min={todayInputValue()} className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />}
            </Field>
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold">学生</span>
              <span className="text-ink-soft">（只能选开通了这一册的学生）快速选择：</span>
              {groups.map((g) => (
                <TButton key={g.id} size="sm" onClick={() => add(students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id))}>
                  {g.name}
                </TButton>
              ))}
              <TButton size="sm" onClick={() => add(eligible.map((s) => s.id))} disabled={eligible.length === 0}>
                全部开通的（{eligible.length}）
              </TButton>
            </div>
            <ul className="grid max-h-[40vh] gap-1.5 overflow-y-auto rounded-xl border-2 border-ink/10 p-2 sm:grid-cols-2">
              {students.map((s) => {
                const ok = has(s)
                const on = sel.has(s.id) && ok
                return (
                  <li key={s.id}>
                    <label className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-1.5 ${!ok ? 'opacity-50' : on ? 'cursor-pointer bg-sun/30' : 'cursor-pointer hover:bg-ink/5'}`}>
                      <input type="checkbox" className="h-5 w-5 accent-[var(--ink)]" checked={on} disabled={!ok} onChange={() => toggle(s.id)} aria-label={s.displayName} />
                      <span className="min-w-0 flex-1 font-display">{s.displayName}</span>
                      {!ok && <span className="shrink-0 text-xs text-ink-soft">未开通</span>}
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
          {error && <p className="text-sm text-[#c2410c]">{error}</p>}
        </div>
      )}
    </Modal>
  )
}

/** List of graduation tests (shown on 布置任务). */
export function BookTestsPanel() {
  const base = useTeacherBase()
  const q = useBookTests()
  const [creating, setCreating] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const items = q.data?.items ?? []
  return (
    <Panel
      title="毕业测试"
      actions={
        <TButton variant="primary" onClick={() => setCreating(true)}>
          ＋ 布置毕业测试
        </TButton>
      }
    >
      {flash && (
        <Notice tone="success" className="mx-5 mt-4">
          {flash}
        </Notice>
      )}
      {q.error && !q.data ? (
        <LoadError message={q.error} />
      ) : !q.data ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty>还没有布置毕业测试。学完一册后，可以从整册抽 30–50 个词做一次测试。</Empty>
      ) : (
        <ul>
          {items.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-4 border-b border-ink/5 px-5 py-4 last:border-0" data-test-id={t.id}>
              <div className="min-w-48 flex-1">
                <div className="font-display text-lg">《{t.bookName}》毕业测试</div>
                <div className="mt-0.5 text-sm text-ink-soft">
                  {t.wordCount} 个词 · {t.counts.total} 名学生 · 布置于 {fmtDate(t.createdAt)}
                  {t.dueAt ? ` · 截止 ${fmtDateTime(t.dueAt)}${isPast(t.dueAt) ? '（已过期）' : ''}` : ''}
                </div>
              </div>
              <div className="w-full sm:w-56">
                <StackBar
                  parts={[
                    { value: t.counts.completed, color: 'var(--status-mastered)', label: '已完成' },
                    { value: t.counts.inProgress, color: 'var(--status-learning)', label: '进行中' },
                    { value: t.counts.notStarted, color: 'var(--status-not-started)', label: '未开始' },
                  ]}
                />
                <div className="mt-1.5 text-xs text-ink-soft">
                  已完成 {t.counts.completed}/{t.counts.total}
                  {t.averagePercent != null ? ` · 平均 ${t.averagePercent}%` : ''}
                </div>
              </div>
              <Link to={`${base}/tests/${t.id}`} className="btn inline-flex items-center bg-white px-3 text-sm !border-2">
                查看结果
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <CreateBookTestDialog
          onClose={() => setCreating(false)}
          onDone={(msg) => {
            setCreating(false)
            setFlash(msg)
          }}
        />
      )}
    </Panel>
  )
}

/** One graduation test's results: per student, per unit, per word. */
export function BookTestPage() {
  const { testId } = useParams()
  const base = useTeacherBase()
  const q = useBookTest(testId)
  const d = q.data
  const [openStudent, setOpenStudent] = useState<string | null>(null)
  const wordText = useMemo(() => Object.fromEntries((d?.words ?? []).map((w) => [w.wordId, w])), [d])

  if (!d) return q.error ? <LoadError message={q.errorStatus === 404 ? '找不到这次测试。' : q.error} /> : <Spinner />
  const t = d.test
  const hardest = [...d.words].filter((w) => w.answeredCount > 0).sort((a, b) => a.correctCount / a.answeredCount - b.correctCount / b.answeredCount)

  return (
    <>
      <Link to={`${base}/assign`} className="mb-2 inline-flex min-h-11 items-center font-display text-ink-soft hover:text-ink">
        ← 返回布置任务
      </Link>
      <PageHeader
        title={`《${t.bookName}》毕业测试`}
        subtitle={`${t.wordCount} 个词 · 布置于 ${fmtDate(t.createdAt)} · 已完成 ${t.counts.completed}/${t.counts.total}${t.averagePercent != null ? ` · 平均 ${t.averagePercent}%` : ''}`}
      />
      <div className="flex flex-col gap-6">
        <Panel title="学生">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px]">
              <thead className="border-b-2 border-ink/10">
                <tr>
                  <th className={thCls}>学生</th>
                  <th className={thCls}>状态</th>
                  <th className={thCls}>得分</th>
                  <th className={thCls}>用时</th>
                  <th className={thCls}>写错的词</th>
                </tr>
              </thead>
              <tbody>
                {d.students.map((s) => {
                  const wrong = s.answers.filter((a) => !a.correct)
                  return (
                    <tr key={s.studentId} className="border-b border-ink/5 align-top last:border-0" data-student={s.studentNumber}>
                      <td className={tdCls}>
                        <Link to={`${base}/students/${s.studentId}`} className="font-display hover:underline">
                          {s.displayName}
                        </Link>
                      </td>
                      <td className={tdCls}>
                        {STATUS[s.status]}
                        {s.status === 'in_progress' && <span className="text-xs text-ink-soft"> {s.answeredCount}/{t.wordCount}</span>}
                      </td>
                      <td className={tdCls}>
                        {s.percent != null ? (
                          <span>
                            <b className="text-lg">{s.percent}%</b>{' '}
                            <span className="text-xs text-ink-soft">
                              {s.correctCount}/{s.totalCount}
                            </span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`${tdCls} text-ink-soft`}>{s.timeSpentMs ? fmtDuration(s.timeSpentMs) : '—'}</td>
                      <td className={tdCls}>
                        {s.status !== 'completed' ? (
                          <span className="text-ink-soft">—</span>
                        ) : wrong.length === 0 ? (
                          <span className="text-[var(--status-graduated)]">全对</span>
                        ) : openStudent === s.studentId ? (
                          <ul className="space-y-0.5 text-sm">
                            {wrong.map((a) => (
                              <li key={a.wordId}>
                                <span className="font-word font-semibold">{wordText[a.wordId]?.text ?? a.wordId}</span>
                                <span className="text-ink-soft"> 写成 </span>
                                <span className="font-word text-[#c2410c]">{a.answer || '（没写）'}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <button type="button" className="text-sm underline underline-offset-4" onClick={() => setOpenStudent(s.studentId)}>
                            {wrong.length} 个，查看
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="各单元">
            <ul>
              {d.units.map((u) => (
                <li key={u.unitId} className="flex items-center gap-3 border-b border-ink/5 px-5 py-3 last:border-0">
                  <span className="min-w-0 flex-1 font-display">{u.unitTitle}</span>
                  <span className="text-sm text-ink-soft">{u.wordCount} 个词</span>
                  <span className="w-24 text-right">{u.answeredCount ? `${Math.round((u.correctCount / u.answeredCount) * 100)}% 正确` : '—'}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="每个词（错得多的在前）">
            {hardest.length === 0 ? (
              <Empty>还没有学生作答。</Empty>
            ) : (
              <ul className="max-h-[420px] overflow-y-auto">
                {hardest.map((w) => (
                  <li key={w.wordId} className="flex items-center gap-3 border-b border-ink/5 px-5 py-2 last:border-0">
                    <span className="font-word font-semibold">{w.text}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-ink-soft">{w.zh ? zhLabel(w.zh) : ''}</span>
                    <span className="text-sm">
                      {w.correctCount}/{w.answeredCount} 对
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}
