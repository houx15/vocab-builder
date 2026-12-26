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
  Segmented,
  StatusChip,
  type ModuleKey,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { ApiFailure } from '../../lib/api'
import {
  addTaskRecipients,
  changeTask,
  invalidate,
  useAction,
  useContentIndex,
  useStudents,
  useTask,
  useTaskWordGrid,
  useTeacherBase,
} from '../data'
import { fmtDue, fmtMinutes, fmtPct, rankingLabel, unitLabel } from '../taskFormat'
import type { ModuleResult, TaskRecipient, WordGrid, WordStatus } from '../types'
import { ConfirmDialog, Notice } from '../ui'

type RowFilter = 'all' | 'attention' | 'review' | 'done'
type ViewMode = 'students' | 'words'

function pendingIdsOf(items: ModuleResult[]): string[] {
  return items.flatMap((i) => i.pendingMark ?? [])
}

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

  const [viewMode, setViewMode] = useState<ViewMode>('students')
  const [wordUnitPick, setWordUnitPick] = useState<string>('')
  const [filter, setFilter] = useState<RowFilter>(() => {
    const f = params.get('filter')
    return f === 'attention' || f === 'review' || f === 'done' ? f : 'all'
  })
  const [cancelConfirm, setCancelConfirm] = useState(false)
  const [flash, setFlash] = useState<string | null>(() => (params.get('created') === '1' ? '任务已发布，学生首页已同步更新。' : null))
  const [rosterErr, setRosterErr] = useState<{ message: string; details: string[] } | null>(null)
  const act = useAction()

  const studentNumMap = useMemo(() => new Map(allStudents.map((s) => [s.id, s.studentNumber])), [allStudents])
  const studentNameMap = useMemo(() => new Map(allStudents.map((s) => [s.id, s.displayName])), [allStudents])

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

  const activeWordUnitId = useMemo(() => {
    if (viewMode !== 'words' || unitIds.length === 0) return null
    return wordUnitPick && unitIds.includes(wordUnitPick) ? wordUnitPick : unitIds[0]
  }, [viewMode, unitIds, wordUnitPick])

  const wordGridQ = useTaskWordGrid(taskId, activeWordUnitId)

  const lateJoiners = useMemo(() => {
    if (!task || !task.groupId || task.cancelledAt) return []
    const existing = new Set(task.recipients.map((r) => r.studentId))
    return groupStudents.filter((s) => !existing.has(s.id))
  }, [task, groupStudents])

  const behindSet = useMemo(() => new Set(task?.behind ?? []), [task])

  // Per-module aggregate counts using exact pendingMark array (Finding 8)
  const modCounts = useMemo(() => {
    const map = new Map<ModuleKey, { done: number; total: number; pendingPapers: number }>()
    if (!task) return map
    for (const m of modules) {
      let done = 0
      let pendingPapers = 0
      for (const r of task.recipients) {
        const items = r.items.filter((i) => i.module === m)
        if (items.length > 0 && items.every((i) => !!i.completedAt)) done++
        pendingPapers += pendingIdsOf(items).length
      }
      map.set(m, { done, total: task.recipients.length, pendingPapers })
    }
    return map
  }, [task, modules])

  const sortedRecipients = useMemo(() => {
    if (!task) return []
    const score = (r: TaskRecipient) => {
      const hasPending = pendingIdsOf(r.items).length > 0
      const allEmpty = r.items.every((i) => !i.completedAt && !i.quizDone && i.done === 0)
      if (allEmpty) return 0
      if (hasPending) return 1
      if (behindSet.has(r.studentId)) return 2
      return 3
    }
    return [...task.recipients].sort((a, b) => score(a) - score(b))
  }, [task, behindSet])

  const filteredRecipients = useMemo(() => {
    return sortedRecipients.filter((r) => {
      const hasPending = pendingIdsOf(r.items).length > 0
      const isDone = !behindSet.has(r.studentId)
      if (filter === 'review') return hasPending
      if (filter === 'done') return isDone
      if (filter === 'attention') return !isDone || hasPending || r.stats.wrongWords.length > 0
      return true
    })
  }, [sortedRecipients, filter, behindSet])

  if (taskQ.error && !task) return <ErrorState message={taskQ.error} onRetry={() => invalidate(`task:${taskId}`)} />
  if (!task) return <LoadingState rows={4} />

  const unitMetas = unitIds.map(id => unitLabel(idx, id))
  const bookNames = [...new Set(unitMetas.map(u => u.bookName).filter(Boolean))]
  const wordCount = unitMetas.reduce((n, u) => n + u.wordCount, 0)
  const heading = unitIds.length <= 1 ? (unitMetas[0]?.title ?? '学习任务') : `${unitMetas[0].title} 等 ${unitIds.length} 单元`
  const due = fmtDue(task.dueAt)
  const pendingPaperIds = task.pendingMark

  const onToggleRank = async () => {
    const res = await act.run(() => changeTask(task.id, { rankEnabled: !task.rankEnabled }))
    if (res) setFlash(res.rankEnabled ? '已开启单元正确率榜' : '已关闭单元正确率榜')
  }

  const onAddLate = async () => {
    if (lateJoiners.length === 0) return
    setRosterErr(null)
    const ids = lateJoiners.map((s) => s.id)
    try {
      const res = await addTaskRecipients(task.id, ids, task.groupId ?? undefined)
      if (res) setFlash(`已向 ${lateJoiners.map((s) => s.displayName).join('、')} 补发此任务`)
    } catch (e) {
      if (e instanceof ApiFailure && (e.status === 409 || e.body?.code === 'roster_changed' || e.body?.code === 'group_changed')) {
        const details = (e.body?.fieldErrors ?? []).map((fe) => {
          const match = /studentIds\.(\d+)/.exec(fe.field)
          const who = match ? lateJoiners[Number(match[1])]?.displayName : undefined
          return who ? `${who}：${fe.message}` : fe.message
        })
        setRosterErr({ message: e.message, details })
      } else {
        act.setError(e instanceof Error ? e.message : String(e))
      }
    }
  }

  const onCancel = async () => {
    const res = await act.run(() => changeTask(task.id, { cancel: true }))
    setCancelConfirm(false)
    if (res) setFlash('任务已撤回，已交卷的听写仍可复核')
  }

  const reviewCount = task.recipients.filter((r) => pendingIdsOf(r.items).length > 0).length
  const attentionCount = task.recipients.filter((r) => behindSet.has(r.studentId) || pendingIdsOf(r.items).length > 0 || r.stats.wrongWords.length > 0).length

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
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--ink-soft)] tabular-nums">
            <span>{task.groupName ? `${task.groupName}（${task.total} 人）` : `指定 ${task.total} 人`}</span>
            {bookNames.length > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{bookNames.join('、')}</span>
              </>
            )}
            {wordCount > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{wordCount} 词</span>
              </>
            )}
            <span aria-hidden>·</span>
            <span className={due.urgent ? 'font-semibold text-[var(--terra-ink)]' : ''}>{due.text}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingPaperIds.length > 0 && (
            <ActionButton variant="secondary" onClick={() => nav(`${base}/dictation/review/${pendingPaperIds[0]}`)}>
              <Icon name="photo-check" size={16} />
              复核听写 ({pendingPaperIds.length})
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

      {taskQ.error && (
        <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]">
          <span>刷新失败（{taskQ.error}），以下为上次数据</span>
          <ActionButton size="sm" variant="secondary" onClick={() => invalidate(`task:${task.id}`)}>
            重试
          </ActionButton>
        </div>
      )}

      {flash && (
        <Notice tone="success" className="mb-3 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-semibold underline">
            知道了
          </button>
        </Notice>
      )}
      {act.error && <div className="mb-3"><ErrorState message={act.error} /></div>}

      {/* Named roster conflict error banner (Finding 1) */}
      {rosterErr && (
        <div role="alert" className="mb-3 rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-3.5 text-sm text-[var(--terra-ink)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">{rosterErr.message}</span>
            <ActionButton
              size="sm"
              variant="secondary"
              onClick={() => {
                setRosterErr(null)
                invalidate('students:', 'groups', `task:${task.id}`)
              }}
            >
              刷新班级名单
            </ActionButton>
          </div>
          {rosterErr.details.length > 0 && (
            <ul className="mt-1.5 list-disc pl-5 text-xs">
              {rosterErr.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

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
          const c = modCounts.get(m) ?? { done: 0, total: task.total, pendingPapers: 0 }
          return (
            <div key={m} className="y-card px-4 py-3">
              <div className="text-xs text-[var(--ink-soft)]">{MODULE_META[m].label}</div>
              <div className={`mt-1 text-[22px] font-bold tabular-nums ${m === 'dictate' && c.pendingPapers > 0 ? 'text-[var(--sun-ink)]' : 'text-[var(--brand)]'}`}>
                {c.done} / {c.total}
                {m === 'dictate' ? ' 已交' : ''}
              </div>
              <div className="text-xs text-[var(--ink-muted)] tabular-nums">
                {m === 'dictate' ? (c.pendingPapers > 0 ? `${c.pendingPapers} 份待复核` : '暂无待复核') : `${Math.round((c.done / Math.max(c.total, 1)) * 100)}%`}
              </div>
            </div>
          )
        })}
      </section>

      {/* Main grid: matrix (按学生 / 按单词) + word mistakes */}
      <section className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="y-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Segmented<ViewMode>
                label="查看维度"
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'students', label: '按学生' },
                  { value: 'words', label: '按单词' },
                ]}
              />

              {viewMode === 'students' ? (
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
              ) : (
                unitIds.length > 1 && (
                  <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="选择单元">
                    {unitIds.map((uid) => (
                      <FilterChip key={uid} active={activeWordUnitId === uid} onClick={() => setWordUnitPick(uid)}>
                        {unitLabel(idx, uid).title}
                      </FilterChip>
                    ))}
                  </div>
                )
              )}
            </div>

            {viewMode === 'students' && lateJoiners.length > 0 && (
              <div className="flex max-w-full flex-wrap items-center gap-2 rounded-2xl bg-[var(--sun-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--sun-ink)]">
                <span className="min-w-0 break-words">
                  新入班 {lateJoiners.length} 人（{lateJoiners.slice(0, 2).map((s) => s.displayName).join('、')}
                  {lateJoiners.length > 2 ? '…' : ''}）未含此任务
                </span>
                <button
                  type="button"
                  disabled={act.busy}
                  onClick={() => void onAddLate()}
                  className="shrink-0 rounded-full bg-[var(--brand)] px-2.5 py-0.5 text-[#fffdf8] hover:opacity-90"
                >
                  补发
                </button>
              </div>
            )}
          </div>

          {viewMode === 'words' ? (
            <TaskWordGridPanel query={wordGridQ} base={base} />
          ) : filteredRecipients.length === 0 ? (
            <EmptyState title="这一筛选下没有学生" />
          ) : (
            <>
              {/* Phone: one block per pupil */}
              <ul className="divide-y divide-[#f0eadc] md:hidden">
                {filteredRecipients.map((r) => {
                  const pendingIds = pendingIdsOf(r.items)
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
                        {pendingIds[0] ? (
                          <Link to={`${base}/dictation/review/${pendingIds[0]}`} className="y-btn y-btn-primary y-btn-sm shrink-0">
                            去复核{pendingIds.length > 1 ? ` (${pendingIds.length})` : ''}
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
                      <th>作答用时</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecipients.map((r) => {
                      const pendingIds = pendingIdsOf(r.items)
                      const warnRow = behindSet.has(r.studentId) || pendingIds.length > 0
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
                              behindSet.has(r.studentId) || pendingIds.length > 0 || r.stats.accuracy == null ? (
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
                            {pendingIds[0] ? (
                              <Link to={`${base}/dictation/review/${pendingIds[0]}`} className="y-btn y-btn-primary y-btn-sm">
                                去复核{pendingIds.length > 1 ? ` (${pendingIds.length})` : ''}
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
              <span>{rankingLabel(task.rankThreshold)}</span>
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
                const pctBar = task.total ? (m.studentIds.length / task.total) * 100 : 0
                const who = m.studentIds.map((id) => studentNameMap.get(id)).filter(Boolean)
                return (
                  <li key={`${m.unitId}:${m.wordId}`} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0 truncate">
                        <span className="font-word text-[15.5px] font-bold text-ink">{m.word}</span>
                        <span className="ml-1.5 text-xs text-[var(--ink-soft)]">{m.meaning}</span>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-[var(--terra-ink)] tabular-nums">{m.studentIds.length} 人错</span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#f2ece0]">
                      <div className="h-full rounded-full bg-[#d6856c]" style={{ width: `${pctBar}%` }} />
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

const WORD_CELL_META: Record<WordStatus, { label: string; bg: string; fg: string; sym: string }> = {
  graduated: { label: '已稳固', bg: '#e3f1df', fg: '#2b6427', sym: '●' },
  mastered: { label: '已掌握', bg: '#e8f3e3', fg: '#2b6427', sym: '●' },
  learning: { label: '学习中', bg: '#fdf4d8', fg: '#8a5e0f', sym: '◐' },
  dormant: { label: '待复习', bg: '#fcece7', fg: '#963f29', sym: '!' },
  not_started: { label: '未开始', bg: '#f3efe6', fg: '#9ca8a0', sym: '·' },
}

function TaskWordGridPanel({
  query,
  base,
}: {
  query: ReturnType<typeof useTaskWordGrid>
  base: string
}) {
  if (query.error && !query.data) return <div className="p-4"><ErrorState message={query.error} /></div>
  if (!query.data) return <div className="p-4"><LoadingState rows={3} /></div>
  const grid: WordGrid = query.data
  if (grid.words.length === 0 || grid.rows.length === 0) {
    return <EmptyState title="暂无单词掌握明细" />
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] bg-[#faf7ef] px-4 py-2 text-[11.5px] text-[var(--ink-soft)]">
        {(['mastered', 'learning', 'dormant', 'not_started'] as WordStatus[]).map((st) => (
          <span key={st} className="inline-flex items-center gap-1">
            <span
              className="inline-grid h-4 w-4 place-items-center rounded text-[10px] font-bold"
              style={{ background: WORD_CELL_META[st].bg, color: WORD_CELL_META[st].fg }}
            >
              {WORD_CELL_META[st].sym}
            </span>
            {WORD_CELL_META[st].label}
          </span>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-[var(--line)] bg-[#fbf8f0]">
              <th className="sticky left-0 z-10 min-w-[108px] bg-[#fbf8f0] px-3 py-2.5 text-left font-bold text-[var(--ink-soft)]">
                学生
              </th>
              {grid.words.map((w) => {
                const pct = grid.rows.length > 0 ? Math.round((w.masteredCount / grid.rows.length) * 100) : 0
                return (
                  <th key={w.wordId} className="min-w-[66px] px-1.5 py-2 text-center font-normal">
                    <div className="font-word text-[13px] font-bold text-ink">{w.text}</div>
                    <div className="mt-0.5 text-[10.5px] text-[var(--ink-muted)] tabular-nums">
                      {w.masteredCount}/{grid.rows.length} ({pct}%)
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f0eadc]">
            {grid.rows.map((row) => (
              <tr key={row.studentId} className="hover:bg-[#faf7ef]/60">
                <td className="sticky left-0 z-10 bg-card px-3 py-2 font-semibold text-ink">
                  <Link to={`${base}/students/${row.studentId}`} className="block max-w-[120px] truncate hover:text-[var(--brand)]">
                    {row.displayName}
                  </Link>
                </td>
                {row.cells.map((st, ci) => {
                  const meta = WORD_CELL_META[st] ?? WORD_CELL_META.not_started
                  const col = grid.words[ci]
                  return (
                    <td key={col?.wordId ?? ci} className="px-1.5 py-2 text-center">
                      <span
                        title={`${row.displayName} · ${col?.text ?? ''}：${meta.label}`}
                        aria-label={`${row.displayName} ${col?.text ?? ''} ${meta.label}`}
                        className="inline-grid h-6 w-6 place-items-center rounded-lg text-[11px] font-bold"
                        style={{ background: meta.bg, color: meta.fg }}
                      >
                        {meta.sym}
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ModuleCell({ items, base }: { items: ModuleResult[]; base: string }) {
  if (items.length === 0) return <span className="text-xs text-[var(--ink-muted)]">—</span>
  const doneCount = items.reduce((n, i) => n + i.done, 0)
  const totalCount = items.reduce((n, i) => n + i.total, 0)
  const allComplete = items.every((i) => !!i.completedAt)
  // Finding 8: use exact per-module pendingMark paper IDs (works for split papers even if only 1 of 2 is handed in!)
  const pendingIds = pendingIdsOf(items)

  if (pendingIds.length > 0) {
    return (
      <Link to={`${base}/dictation/review/${pendingIds[0]}`}>
        <StatusChip tone="prog" icon="photo-check">
          {pendingIds.length > 1 ? `待复核 (${pendingIds.length})` : allComplete ? '已交 · 待复核' : `${doneCount}/${totalCount} · 待复核`}
        </StatusChip>
      </Link>
    )
  }
  if (allComplete) {
    const first = items[0]
    const detail =
      first.module === 'learn' && totalCount > 0 && items.every(i => i.accuracy != null)
        ? fmtPct(items.reduce((sum, i) => sum + (i.accuracy ?? 0) * i.total, 0) / totalCount)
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
  if (doneCount === 0 && items.some(i => i.quizDone)) {
    return <span className="text-xs text-[var(--sun-ink)]">待拼写</span>
  }
  if (doneCount > 0) {
    const waitingQuiz =
      items[0].module === 'learn' &&
      totalCount > 0 &&
      items.every((i) => (i.spellDone ?? i.done) >= i.total) &&
      items.some((i) => !i.completedAt)
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--sun-ink)] tabular-nums">
        <Icon name="prog-circle" size={15} />
        {waitingQuiz ? '待小测' : `${doneCount}/${totalCount || '?'}`}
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
