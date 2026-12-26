import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ActionButton,
  DataTable,
  EmptyState,
  ErrorState,
  FilterChip,
  LoadingState,
  MODULE_META,
  StatusChip,
  type ModuleKey,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import {
  addTaskRecipients,
  changeTask,
  useAction,
  useContentIndex,
  useStudents,
  useTask,
  useTeacherBase,
} from '../data'
import { fmtDue, fmtMinutes, fmtPct, unitLabel } from '../taskFormat'
import type { ModuleResult, TaskRecipient } from '../types'
import { ConfirmDialog, Notice } from '../ui'

type RowFilter = 'all' | 'attention' | 'review' | 'done'

export function TaskDetailPage() {
  const { taskId } = useParams()
  const [params] = useSearchParams()
  const base = useTeacherBase()
  const nav = useNavigate()
  const taskQ = useTask(taskId)
  const idx = useContentIndex().data
  const task = taskQ.data
  const groupStudentsQ = useStudents(task?.groupId ?? null)
  const allStudentsQ = useStudents()
  const groupStudents = useMemo(() => groupStudentsQ.data?.items ?? [], [groupStudentsQ.data])
  const allStudents = useMemo(() => allStudentsQ.data?.items ?? [], [allStudentsQ.data])

  const [filter, setFilter] = useState<RowFilter>(() => {
    const f = params.get('filter')
    return f === 'attention' || f === 'review' || f === 'done' ? f : 'all'
  })
  const [cancelConfirm, setCancelConfirm] = useState(false)
  const [flash, setFlash] = useState<string | null>(() => (params.get('created') === '1' ? '任务已发布，学生首页已同步更新。' : null))
  const act = useAction()

  const studentNumMap = useMemo(() => new Map(allStudents.map((s) => [s.id, s.studentNumber])), [allStudents])
  const studentNameMap = useMemo(() => new Map(allStudents.map((s) => [s.id, s.displayName])), [allStudents])

  // Distinct units & modules in this task
  const { unitIds, modules } = useMemo(() => {
    if (!task) return { unitIds: [] as string[], modules: [] as ModuleKey[] }
    const uSet = new Set<string>()
    const mSet = new Set<ModuleKey>()
    for (const r of task.recipients) {
      for (const it of r.items) {
        uSet.add(it.unitId)
        if (it.module === 'read' || it.module === 'learn' || it.module === 'dictate') mSet.add(it.module)
      }
    }
    const order: ModuleKey[] = ['read', 'learn', 'dictate']
    return { unitIds: [...uSet], modules: order.filter((m) => mSet.has(m)) }
  }, [task])

  // Late-joining class members not yet in recipients
  const lateJoiners = useMemo(() => {
    if (!task || !task.groupId || task.cancelledAt) return []
    const existing = new Set(task.recipients.map((r) => r.studentId))
    return groupStudents.filter((s) => !existing.has(s.id))
  }, [task, groupStudents])

  const behindSet = useMemo(() => new Set(task?.behind ?? []), [task])

  // Per-module aggregate counts
  const modCounts = useMemo(() => {
    const map = new Map<ModuleKey, { done: number; total: number; pendingMark: number }>()
    if (!task) return map
    for (const m of modules) {
      let done = 0
      let pendingMark = 0
      for (const r of task.recipients) {
        const items = r.items.filter((i) => i.module === m)
        if (items.length > 0 && items.every((i) => !!i.completedAt)) done++
        if (items.some((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked)) pendingMark++
      }
      map.set(m, { done, total: task.recipients.length, pendingMark })
    }
    return map
  }, [task, modules])

  const sortedRecipients = useMemo(() => {
    if (!task) return []
    const score = (r: TaskRecipient) => {
      const hasPending = r.items.some((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked)
      const allEmpty = r.items.every((i) => !i.completedAt && i.done === 0)
      if (allEmpty) return 0
      if (hasPending) return 1
      if (behindSet.has(r.studentId)) return 2
      return 3
    }
    return [...task.recipients].sort((a, b) => score(a) - score(b))
  }, [task, behindSet])

  const filteredRecipients = useMemo(() => {
    return sortedRecipients.filter((r) => {
      const hasPending = r.items.some((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked)
      const isDone = !behindSet.has(r.studentId)
      if (filter === 'review') return hasPending
      if (filter === 'done') return isDone
      if (filter === 'attention') return !isDone || hasPending || r.stats.wrongWords.length > 0
      return true
    })
  }, [sortedRecipients, filter, behindSet])

  if (taskQ.error && !task) return <ErrorState message={taskQ.error} />
  if (!task) return <LoadingState rows={4} />

  const firstUnit = unitIds[0] ? unitLabel(idx, unitIds[0]) : { title: '学习任务', bookName: '', wordCount: 0 }
  const heading = unitIds.length <= 1 ? firstUnit.title : `${firstUnit.title} 等 ${unitIds.length} 单元`
  const due = fmtDue(task.dueAt)
  const firstPendingDictation = task.pendingMark[0]

  const onAddLate = async () => {
    const res = await act.run(() => addTaskRecipients(task.id, lateJoiners.map((s) => s.id)))
    if (res) setFlash(`已补发给 ${lateJoiners.map((s) => s.displayName).join('、')}`)
  }

  const onToggleRank = async () => {
    const res = await act.run(() => changeTask(task.id, { rankEnabled: !task.rankEnabled }))
    if (res) setFlash(res.rankEnabled ? '已开启单元榜' : '已关闭单元榜')
  }

  const onCancel = async () => {
    setCancelConfirm(false)
    const res = await act.run(() => changeTask(task.id, { cancel: true }))
    if (res) setFlash('任务已撤回')
  }

  const reviewCount = task.pendingMark.length
  const attentionCount = sortedRecipients.filter((r) => behindSet.has(r.studentId) || r.items.some((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked) || r.stats.wrongWords.length > 0).length

  return (
    <div>
      <Link to={`${base}/data`} className="mb-2 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--brand)] hover:underline">
        <Icon name="arrow-left" size={15} />
        返回学情
      </Link>

      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-word text-[24px] font-bold leading-tight text-ink">{heading}</h1>
            {task.cancelledAt && <StatusChip tone="idle">已撤回</StatusChip>}
          </div>
          <p className="mt-1 text-[13px] text-[var(--ink-soft)] tabular-nums">
            {task.groupName ? `${task.groupName}（${task.total} 人）` : `指定 ${task.total} 人`}
            {firstUnit.bookName ? ` · ${firstUnit.bookName}` : ''}
            {firstUnit.wordCount ? ` · ${firstUnit.wordCount} 词` : ''}
            {` · ${due.text}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {firstPendingDictation && (
            <ActionButton onClick={() => nav(`${base}/dictation/review/${firstPendingDictation}`)}>
              <Icon name="photo-check" size={16} />
              复核听写 ({reviewCount})
            </ActionButton>
          )}
          <ActionButton variant="primary" onClick={() => nav(`${base}/reports/${task.id}`)}>
            <Icon name="share" size={16} />
            导出学情报告
          </ActionButton>
          {!task.cancelledAt && (
            <ActionButton variant="quiet" onClick={() => setCancelConfirm(true)}>
              撤回
            </ActionButton>
          )}
        </div>
      </header>

      {flash && (
        <Notice tone="success" className="mb-3 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-semibold underline">
            知道了
          </button>
        </Notice>
      )}
      {act.error && <div className="mb-3"><ErrorState message={act.error} /></div>}

      {/* 4 KPI summary cards */}
      <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="y-card px-4 py-3">
          <div className="text-xs text-[var(--ink-soft)]">全班完成</div>
          <div className="mt-1 text-[22px] font-bold text-ink tabular-nums">
            {task.done} / {task.total}
          </div>
          <div className="text-xs text-[var(--ink-muted)] tabular-nums">
            {task.stats.accuracy != null ? `正确率 ${fmtPct(task.stats.accuracy)}` : `未完成 ${task.behind.length} 人`}
          </div>
        </div>

        {modules.map((m) => {
          const c = modCounts.get(m) ?? { done: 0, total: task.total, pendingMark: 0 }
          return (
            <div key={m} className="y-card px-4 py-3">
              <div className="text-xs text-[var(--ink-soft)]">{MODULE_META[m].label}</div>
              <div className={`mt-1 text-[22px] font-bold tabular-nums ${m === 'dictate' && c.pendingMark > 0 ? 'text-[var(--sun-ink)]' : 'text-[var(--brand)]'}`}>
                {c.done} / {c.total}
                {m === 'dictate' ? ' 已交' : ''}
              </div>
              <div className="text-xs text-[var(--ink-muted)] tabular-nums">
                {m === 'dictate' ? (c.pendingMark > 0 ? `${c.pendingMark} 份待复核` : '全部已核') : `${Math.round((c.done / Math.max(c.total, 1)) * 100)}%`}
              </div>
            </div>
          )
        })}
      </section>

      {/* Main grid: matrix + word mistakes */}
      <section className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="y-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
            <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="筛选学生">
              <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} count={task.recipients.length}>
                全部
              </FilterChip>
              <FilterChip active={filter === 'attention'} onClick={() => setFilter('attention')} count={attentionCount}>
                需关注
              </FilterChip>
              {reviewCount > 0 && (
                <FilterChip active={filter === 'review'} onClick={() => setFilter('review')} count={reviewCount}>
                  待复核
                </FilterChip>
              )}
              <FilterChip active={filter === 'done'} onClick={() => setFilter('done')} count={task.done}>
                已完成
              </FilterChip>
            </div>

            {lateJoiners.length > 0 && (
              <div className="flex items-center gap-2 rounded-full bg-[var(--sun-soft)] px-3 py-1 text-xs font-semibold text-[var(--sun-ink)]">
                <span>
                  新入班 {lateJoiners.length} 人（{lateJoiners.slice(0, 2).map((s) => s.displayName).join('、')}
                  {lateJoiners.length > 2 ? '…' : ''}）未含此任务
                </span>
                <button
                  type="button"
                  disabled={act.busy}
                  onClick={() => void onAddLate()}
                  className="rounded-full bg-[var(--brand)] px-2.5 py-0.5 text-[#fffdf8] hover:opacity-90"
                >
                  补发
                </button>
              </div>
            )}
          </div>

          {filteredRecipients.length === 0 ? (
            <EmptyState title="这一筛选下没有学生" />
          ) : (
            <>
              {/* Phone: one block per pupil (no squished table) */}
              <ul className="divide-y divide-[#f0eadc] md:hidden">
                {filteredRecipients.map((r) => {
                  const pendingItem = r.items.find((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked)
                  return (
                    <li key={r.studentId} className="px-4 py-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <Link to={`${base}/students/${r.studentId}`} className="block truncate text-[15px] font-bold text-ink">
                            {r.nickname}
                          </Link>
                          <div className="font-word text-xs text-[var(--ink-muted)] tabular-nums">
                            {studentNumMap.get(r.studentId) ?? ''}
                            {r.stats.responseMs ? ` · ${fmtMinutes(r.stats.responseMs)}` : ''}
                          </div>
                        </div>
                        {pendingItem?.dictationIds[0] ? (
                          <Link to={`${base}/dictation/review/${pendingItem.dictationIds[0]}`} className="y-btn y-btn-primary y-btn-sm shrink-0">
                            去复核
                          </Link>
                        ) : (
                          <Link to={`${base}/reports/${task.id}?student=${r.studentId}`} className="y-btn y-btn-secondary y-btn-sm shrink-0">
                            家长卡
                          </Link>
                        )}
                      </div>

                      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-[#faf7ef] p-2.5">
                        {modules.map((m) => (
                          <div key={m} className="flex flex-col gap-1">
                            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">{MODULE_META[m].label}</span>
                            <ModuleCell items={r.items.filter((i) => i.module === m)} base={base} />
                          </div>
                        ))}
                      </div>

                      {r.stats.wrongWords.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          <span className="text-[11px] text-[var(--ink-muted)]">错词</span>
                          {r.stats.wrongWords.slice(0, 4).map((w) => (
                            <span key={`${w.unitId}:${w.wordId}`} className="rounded-md bg-[var(--terra-soft)] px-1.5 py-0.5 font-word text-xs font-bold text-[var(--terra-ink)]">
                              {w.word}
                            </span>
                          ))}
                          {r.stats.wrongWords.length > 4 && (
                            <span className="text-xs font-bold text-[var(--terra-ink)]">+{r.stats.wrongWords.length - 4}</span>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>

              {/* Tablet / Desktop: full matrix table */}
              <div className="hidden md:block">
                <DataTable>
                  <thead>
                    <tr>
                      <th>学生</th>
                      {modules.map((m) => (
                        <th key={m}>{MODULE_META[m].label}</th>
                      ))}
                      <th>错词</th>
                      <th>用时</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecipients.map((r) => {
                      const pendingItem = r.items.find((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked)
                      const warnRow = behindSet.has(r.studentId) || !!pendingItem
                      return (
                        <tr key={r.studentId} className={warnRow ? 'row-warn' : ''}>
                          <td>
                            <Link to={`${base}/students/${r.studentId}`} className="font-bold text-ink hover:text-[var(--brand)]">
                              {r.nickname}
                            </Link>
                            <div className="font-word text-[11.5px] text-[var(--ink-muted)]">{studentNumMap.get(r.studentId) ?? ''}</div>
                          </td>

                          {modules.map((m) => (
                            <td key={m}>
                              <ModuleCell items={r.items.filter((i) => i.module === m)} base={base} />
                            </td>
                          ))}

                          <td>
                            {r.stats.wrongWords.length === 0 ? (
                              behindSet.has(r.studentId) ? (
                                <span className="text-[var(--ink-muted)]">—</span>
                              ) : (
                                <StatusChip tone="done">全对</StatusChip>
                              )
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {r.stats.wrongWords.slice(0, 2).map((w) => (
                                  <span key={`${w.unitId}:${w.wordId}`} className="rounded-md bg-[var(--terra-soft)] px-1.5 py-0.5 font-word text-xs font-bold text-[var(--terra-ink)]">
                                    {w.word}
                                  </span>
                                ))}
                                {r.stats.wrongWords.length > 2 && (
                                  <span className="rounded-md bg-[var(--terra-soft)] px-1.5 py-0.5 text-xs font-bold text-[var(--terra-ink)] tabular-nums">
                                    +{r.stats.wrongWords.length - 2}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="whitespace-nowrap text-xs text-[var(--ink-soft)] tabular-nums">{fmtMinutes(r.stats.responseMs)}</td>

                          <td className="text-right">
                            {pendingItem?.dictationIds[0] ? (
                              <Link to={`${base}/dictation/review/${pendingItem.dictationIds[0]}`} className="y-btn y-btn-primary y-btn-sm">
                                去复核
                              </Link>
                            ) : (
                              <Link to={`${base}/reports/${task.id}?student=${r.studentId}`} className="y-btn y-btn-secondary y-btn-sm">
                                家长卡
                              </Link>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </DataTable>
              </div>
            </>
          )}

          {task.groupId && !task.cancelledAt && (
            <div className="flex items-center justify-between border-t border-[var(--line)] bg-[#faf7ef] px-4 py-2.5 text-xs text-[var(--ink-soft)]">
              <span>单元正确率榜（满 5 人交齐显示前三名与本人位置）</span>
              <button
                type="button"
                role="switch"
                aria-checked={task.rankEnabled}
                disabled={act.busy}
                onClick={() => void onToggleRank()}
                className={`relative h-5 w-9 rounded-full transition-colors ${task.rankEnabled ? 'bg-[var(--brand)]' : 'bg-[#d0d6cc]'}`}
              >
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#fffdf8] transition-all ${task.rankEnabled ? 'right-0.5' : 'left-0.5'}`} />
              </button>
            </div>
          )}
        </div>

        {/* Right: Task mistakes */}
        <aside className="y-card p-4">
          <h2 className="text-[15px] font-bold text-ink">本任务错词分布</h2>
          {task.mistakes.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--ink-muted)]">还没有错词记录</p>
          ) : (
            <ul className="mt-3 divide-y divide-[#f0eadc]">
              {task.mistakes.slice(0, 8).map((m) => {
                const pctBar = m.attempts > 0 ? Math.min(100, Math.round((m.errors / m.attempts) * 100)) : 40
                const who = m.studentIds.map((id) => studentNameMap.get(id)).filter(Boolean)
                return (
                  <li key={`${m.unitId}:${m.wordId}`} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0 truncate">
                        <span className="font-word text-[15.5px] font-bold text-ink">{m.word}</span>
                        <span className="ml-1.5 text-xs text-[var(--ink-soft)]">{m.meaning}</span>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-[var(--terra-ink)] tabular-nums">{m.errors} 人错</span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#f2ece0]">
                      <div className="h-full rounded-full bg-[#d6856c]" style={{ width: `${Math.max(pctBar, 10)}%` }} />
                    </div>
                    {m.spellings.length > 0 && (
                      <div className="mt-1 text-[11.5px] text-[var(--ink-soft)]">
                        错拼：<span className="font-word">{m.spellings.slice(0, 3).join(' / ')}</span>
                      </div>
                    )}
                    {who.length > 0 && (
                      <div className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">{who.slice(0, 5).join('、')}{who.length > 5 ? ` 等 ${who.length} 人` : ''}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </aside>
      </section>

      <ConfirmDialog
        open={cancelConfirm}
        danger
        title="撤回这份任务？"
        message="撤回后学生首页不再显示未完成项；已交卷的听写与已完成记录仍保留。"
        confirmLabel="撤回任务"
        onConfirm={() => void onCancel()}
        onCancel={() => setCancelConfirm(false)}
      />
    </div>
  )
}

function ModuleCell({ items, base }: { items: ModuleResult[]; base: string }) {
  if (items.length === 0) return <span className="text-xs text-[var(--ink-muted)]">—</span>
  const doneCount = items.reduce((n, i) => n + i.done, 0)
  const totalCount = items.reduce((n, i) => n + i.total, 0)
  const allComplete = items.every((i) => !!i.completedAt)
  const pendingDict = items.find((i) => i.dictationIds.length > 0 && i.completedAt && !i.marked)

  if (pendingDict) {
    return (
      <Link to={`${base}/dictation/review/${pendingDict.dictationIds[0]}`}>
        <StatusChip tone="prog" icon="photo-check">
          已交 · 待复核
        </StatusChip>
      </Link>
    )
  }
  if (allComplete) {
    const first = items[0]
    const detail =
      first.module === 'learn' && first.accuracy != null
        ? fmtPct(first.accuracy)
        : totalCount > 0
          ? `${doneCount}/${totalCount}`
          : '已完成'
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[#2b6427] tabular-nums">
        <Icon name="check-circle" size={15} />
        {detail}
      </span>
    )
  }
  if (doneCount > 0) {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--sun-ink)] tabular-nums">
        <Icon name="prog-circle" size={15} />
        {doneCount}/{totalCount || '?'}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-[var(--ink-muted)]">
      <Icon name="empty-circle" size={15} />
      未开始
    </span>
  )
}
