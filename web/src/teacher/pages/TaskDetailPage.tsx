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
import { hasAnyActivity, fmtDue, fmtPct, rankingLabel, unitLabel } from '../taskFormat'
import type { ModuleResult, TaskRecipient, WordGrid, WordStatus } from '../types'
import { ConfirmDialog, Notice } from '../ui'

type RowFilter = 'all' | 'unfinished' | 'done'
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
    return f === 'unfinished' || f === 'attention' ? 'unfinished' : f === 'done' ? 'done' : 'all'
  })
  const [cancelConfirm, setCancelConfirm] = useState(false)
  const [flash, setFlash] = useState<string | null>(() => (params.get('created') === '1' ? '任务已发布' : null))
  const [adding, setAdding] = useState(false)
  const [rosterErr, setRosterErr] = useState<{ message: string; details: string[]; missingBook: boolean } | null>(null)
  const act = useAction()

  const studentNumMap = useMemo(() => new Map(allStudents.map((s) => [s.id, s.studentNumber])), [allStudents])

  const { unitIds, modules } = useMemo(() => {
    if (!task) return { unitIds: [] as string[], modules: [] as ModuleKey[] }
    const uSet = new Set<string>()
    const mSet = new Set<ModuleKey>()
    for (const r of task.recipients) {
      for (const it of r.items) {
        if (it.unitId) uSet.add(it.unitId)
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
    if (!task || !task.groupId || task.cancelledAt || task.weakWordCount || !task.dueAt || fmtDue(task.dueAt).past) return []
    const existing = new Set(task.recipients.map((r) => r.studentId))
    return groupStudents.filter((s) => !existing.has(s.id))
  }, [task, groupStudents])

  const behindSet = useMemo(() => new Set(task?.behind ?? []), [task])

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

  // Unfinished pupils first (not started, then in progress), then finished pupils. All pupils listed.
  const sortedRecipients = useMemo(() => {
    if (!task) return []
    const score = (r: TaskRecipient) => {
      if (!behindSet.has(r.studentId)) return 3
      const started = hasAnyActivity(r)
      return started ? 1 : 0
    }
    return [...task.recipients].sort((a, b) => score(a) - score(b))
  }, [task, behindSet])

  const filteredRecipients = useMemo(() => {
    return sortedRecipients.filter((r) => {
      const isDone = !behindSet.has(r.studentId)
      if (filter === 'unfinished') return !isDone
      if (filter === 'done') return isDone
      return true
    })
  }, [sortedRecipients, filter, behindSet])

  if (taskQ.error && !task) {
    return (
      <div>
        <Link to={`${base}/data`} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline">
          <Icon name="arrow-left" size={15} />
          学情
        </Link>
        <ErrorState
          message={taskQ.errorStatus === 404 ? '找不到这项任务（可能已被删除）。' : taskQ.error}
          onRetry={taskQ.errorStatus === 404 || taskQ.errorStatus === 403 ? undefined : () => invalidate(`task:${taskId}`)}
        />
      </div>
    )
  }
  if (!task) return <LoadingState rows={4} />

  const isPersonalWeak = !!task.weakWordCount
  const unitMetas = unitIds.map((id) => unitLabel(idx, id))
  const bookNames = [...new Set(unitMetas.map((u) => u.bookName).filter(Boolean))]
  const wordCount = unitMetas.reduce((n, u) => n + u.wordCount, 0)
  const heading = isPersonalWeak
    ? '个性化听写'
    : unitIds.length <= 1
      ? (unitMetas[0]?.title ?? '学习任务')
      : `${unitMetas[0].title} 等 ${unitIds.length} 单元`
  const due = fmtDue(task.dueAt)
  const allDone = task.total > 0 && task.done >= task.total
  const pendingPaperIds = task.pendingMark
  const unfinishedCount = task.recipients.filter((r) => behindSet.has(r.studentId)).length

  const onToggleRank = async () => {
    const res = await act.run(() => changeTask(task.id, { rankEnabled: !task.rankEnabled }))
    if (res) setFlash(res.rankEnabled ? '已开启单元正确率榜' : '已关闭单元正确率榜')
  }

  const onAddLate = async () => {
    if (adding || lateJoiners.length === 0) return
    setAdding(true)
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
        const missingBook = e.code === 'no_common_book'
        setRosterErr({ message: e.message, details: missingBook ? [] : details, missingBook })
      } else {
        act.setError(e instanceof Error ? e.message : String(e))
      }
    } finally {
      setAdding(false)
    }
  }

  const onCancel = async () => {
    const res = await act.run(() => changeTask(task.id, { cancel: true }))
    setCancelConfirm(false)
    if (res) setFlash('任务已撤回，已交卷的听写仍可批改')
  }

  return (
    <div>
      <Link
        to={`${base}/data`}
        className="mb-2 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--brand)] hover:underline"
      >
        <Icon name="arrow-left" size={15} />
        学情
      </Link>

      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-word text-[24px] font-bold leading-tight text-ink">{heading}</h1>
            {task.cancelledAt && <StatusChip tone="idle">已撤回</StatusChip>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] text-[var(--ink-soft)] tabular-nums">
            {task.groupId && task.groupName ? (
              <Link to={`${base}/groups/${task.groupId}`} className="font-semibold text-[var(--brand)] hover:underline">
                {task.groupName} →
              </Link>
            ) : (
              <span>指定 {task.total} 人</span>
            )}
            {bookNames.length > 0 && <span>{bookNames.join('、')}</span>}
            {!isPersonalWeak && wordCount > 0 && <span>{wordCount} 词</span>}
            {isPersonalWeak && <span>每人最多 {task.weakWordCount} 词</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingPaperIds.length > 0 && (
            <ActionButton variant="secondary" onClick={() => nav(`${base}/dictation/review/${pendingPaperIds[0]}`)}>
              <Icon name="photo-check" size={16} />
              批改听写 ({pendingPaperIds.length})
            </ActionButton>
          )}
          {!task.cancelledAt && (
            <ActionButton variant="quiet" onClick={() => setCancelConfirm(true)}>
              撤回
            </ActionButton>
          )}
        </div>
      </header>

      {taskQ.error && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]"
        >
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
      {act.error && (
        <div className="mb-3">
          <ErrorState message={act.error} />
        </div>
      )}

      {rosterErr && (
        <div role="alert" className="mb-3 rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-3.5 text-sm text-[var(--terra-ink)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">{rosterErr.message}</span>
            {rosterErr.missingBook ? (
              <Link className="y-btn y-btn-secondary y-btn-sm" to={task.groupId ? `${base}/students?group=${task.groupId}` : `${base}/students`}>开通教材</Link>
            ) : <ActionButton
              size="sm"
              variant="secondary"
              onClick={() => {
                setRosterErr(null)
                invalidate('students:', 'groups', `task:${task.id}`)
              }}
            >
              刷新班级名单
            </ActionButton>}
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

      {/* First summary line: deadline state, 已打卡 x/y, per-part counts, average accuracy */}
      <section className="y-card mb-4 px-4 py-3.5" aria-label="任务概况">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 tabular-nums">
          <div className="inline-flex items-center gap-2">
            <StatusChip tone={due.past ? 'idle' : !allDone && due.urgent ? 'warn' : 'brand'}>
              {due.past ? '已截止' : '未截止'}
            </StatusChip>
            <span className={`text-sm font-semibold ${!allDone && due.urgent && !due.past ? 'text-[var(--terra-ink)]' : 'text-ink'}`}>
              {due.past ? due.text.replace(/^已截止（(.*)）$/, '$1') : due.text}
            </span>
          </div>

          <div className="text-[15px] font-bold text-[var(--brand)]">
            已打卡 {task.done} / {task.total} 人
          </div>

          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] text-[var(--ink-soft)]">
            {modules.map((m) => {
              const c = modCounts.get(m) ?? { done: 0, total: task.total, pendingPapers: 0 }
              return (
                <span key={m}>
                  {MODULE_META[m].label}{' '}
                  <b className="text-ink">
                    {c.done}/{c.total}
                  </b>
                </span>
              )
            })}
            <span>
              {task.stats.accuracy != null ? (
                <>
                  平均正确率 <b className="text-[var(--brand)]">{fmtPct(task.stats.accuracy)}</b>
                </>
              ) : (
                <span className="text-[var(--ink-muted)]">还没有成绩</span>
              )}
            </span>
          </div>
        </div>
      </section>

      {/* Pupils table / Word grid */}
      <section className="y-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {!isPersonalWeak && unitIds.length > 0 && (
              <Segmented<ViewMode>
                label="查看维度"
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'students', label: '按学生' },
                  { value: 'words', label: '按单词' },
                ]}
              />
            )}

            {viewMode === 'students' ? (
              <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="筛选学生">
                <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} count={task.recipients.length}>
                  全部
                </FilterChip>
                <FilterChip active={filter === 'unfinished'} onClick={() => setFilter('unfinished')} count={unfinishedCount}>
                  未打卡
                </FilterChip>
                <FilterChip active={filter === 'done'} onClick={() => setFilter('done')} count={task.done}>
                  已打卡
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
                另有 {lateJoiners.length} 人（{lateJoiners.slice(0, 2).map((s) => s.displayName).join('、')}
                {lateJoiners.length > 2 ? '…' : ''}）未收到任务
              </span>
              <button
                type="button"
                disabled={adding || act.busy}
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
            {/* Phone: one clean block per pupil */}
            <ul className="divide-y divide-[#f0eadc] md:hidden">
              {filteredRecipients.map((r) => {
                const pendingIds = pendingIdsOf(r.items)
                const active = hasAnyActivity(r)
                const unfinished = behindSet.has(r.studentId)
                return (
                  <li key={r.studentId} className={`px-4 py-3 ${unfinished ? 'bg-[#fff9f6]' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <Link to={`${base}/tasks/${task.id}/students/${r.studentId}`} className="font-bold text-[var(--brand)] hover:underline">
                          {r.nickname}
                        </Link>
                        <span className="ml-2 text-xs text-[var(--ink-soft)] tabular-nums">
                          {r.stats.accuracy != null ? `正确率 ${fmtPct(r.stats.accuracy)}` : '还没有成绩'}
                        </span>
                      </div>
                      {pendingIds[0] ? (
                        <Link to={`${base}/dictation/review/${pendingIds[0]}`} className="y-btn y-btn-primary y-btn-sm shrink-0">
                          去批改
                        </Link>
                      ) : active ? (
                        <Link to={`${base}/reports/${task.id}?student=${r.studentId}`} className="y-btn y-btn-secondary y-btn-sm shrink-0">
                          分享报告
                        </Link>
                      ) : null}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                      {modules.map((m) => (
                        <div key={m} className="inline-flex items-center gap-1.5">
                          <span className="text-[var(--ink-muted)]">{MODULE_META[m].label}</span>
                          <QuietModuleCell items={r.items.filter((i) => i.module === m)} base={base} />
                        </div>
                      ))}
                    </div>
                  </li>
                )
              })}
            </ul>

            {/* Tablet / Desktop: full table listing ALL pupils cleanly */}
            <div className="hidden md:block">
              <DataTable>
                <thead>
                  <tr>
                    <th>学生</th>
                    {modules.map((m) => (
                      <th key={m}>{MODULE_META[m].label}</th>
                    ))}
                    <th>正确率</th>
                    <th className="text-right">报告</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRecipients.map((r) => {
                    const pendingIds = pendingIdsOf(r.items)
                    const active = hasAnyActivity(r)
                    const warnRow = behindSet.has(r.studentId) || pendingIds.length > 0
                    return (
                      <tr key={r.studentId} className={warnRow ? 'row-warn' : ''}>
                        <td>
                          <Link to={`${base}/tasks/${task.id}/students/${r.studentId}`} className="font-bold text-[var(--brand)] hover:underline">
                            {r.nickname}
                          </Link>
                          {studentNumMap.get(r.studentId) && (
                            <span className="ml-2 font-word text-[11.5px] text-[var(--ink-muted)] tabular-nums">
                              {studentNumMap.get(r.studentId)}
                            </span>
                          )}
                        </td>

                        {modules.map((m) => (
                          <td key={m}>
                            <QuietModuleCell items={r.items.filter((i) => i.module === m)} base={base} />
                          </td>
                        ))}

                        <td className="whitespace-nowrap tabular-nums">
                          {r.stats.accuracy != null ? (
                            <b className="text-ink">{fmtPct(r.stats.accuracy)}</b>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">还没有成绩</span>
                          )}
                        </td>

                        <td className="text-right">
                          {pendingIds[0] ? (
                            <Link to={`${base}/dictation/review/${pendingIds[0]}`} className="y-btn y-btn-primary y-btn-sm">
                              去批改{pendingIds.length > 1 ? ` (${pendingIds.length})` : ''}
                            </Link>
                          ) : active ? (
                            <Link to={`${base}/reports/${task.id}?student=${r.studentId}`} className="y-btn y-btn-secondary y-btn-sm">
                              分享报告
                            </Link>
                          ) : null}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </DataTable>
            </div>
          </>
        )}

        {task.groupId && !task.cancelledAt && modules.includes('learn') && (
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

/**
 * Quiet per-part cell per picture-notes.md #3:
 * - Finished = green tick icon (no word badge)
 * - Not started = quiet dash `—`
 * - Only in-progress carries words (`进行中 10/14` / `进行中` / `待批改`)
 */
function QuietModuleCell({ items, base }: { items: ModuleResult[]; base: string }) {
  if (items.length === 0) return <span className="text-xs text-[var(--ink-muted)]">—</span>
  const doneCount = items.reduce((n, i) => n + i.done, 0)
  const totalCount = items.reduce((n, i) => n + i.total, 0)
  const allComplete = items.every((i) => !!i.completedAt)
  const pendingIds = pendingIdsOf(items)

  const graded = items[0].module === 'dictate' ? items.flatMap(i => i.stats?.words ?? []) : []
  const n = graded.reduce((sum,w) => sum+w.attempts,0)
  const hits = n-graded.reduce((sum,w) => sum+w.errors,0)
  const rate = n ? <span className="block text-xs font-bold text-[var(--brand)]">{Math.round(hits*100/n)}% · {hits}/{n}</span> : null
  if (pendingIds.length > 0) {
    return (
      <Link to={`${base}/dictation/review/${pendingIds[0]}`}>
        <StatusChip tone="prog" icon="photo-check">
          {pendingIds.length > 1 ? `待批改 (${pendingIds.length})` : '待批改'}
        </StatusChip>
        {rate}
      </Link>
    )
  }

  if (rate && allComplete) return <Link to={`${base}/dictation/review/${items[0].dictationIds[0]}`}>{rate}</Link>
  if (allComplete) {
    return (
      <span className="inline-flex items-center text-[#2b6427]" aria-label="已完成" title="已完成">
        <Icon name="check-circle" size={17} />
      </span>
    )
  }

  const turns = items.filter(i => i.heard && !i.completedAt)
  if (turns.length) return <span className="font-semibold text-[var(--brand)]">{turns.map(i => i.heard + '/' + i.turnTotal).join(' · ')}</span>
  if (doneCount > 0 || items.some((i) => i.started || i.quizDone)) {
    const label = totalCount > 0 && doneCount > 0 ? `进行中 ${doneCount}/${totalCount}` : '进行中'
    return (
      <StatusChip tone="prog" className="tabular-nums">
        {label}
      </StatusChip>
    )
  }

  return (
    <span className="text-sm text-[var(--ink-muted)]" aria-label="未开始">
      —
    </span>
  )
}

const WORD_CELL_META: Record<WordStatus | 'consolidating' | 'tricky', { label: string; bg: string; fg: string; sym: string }> = {
  tricky: { label: '需加强', bg: '#fcece7', fg: '#963f29', sym: '!' },
  consolidating: { label: '巩固中', bg: '#fdf4d8', fg: '#8a5e0f', sym: '◐' },
  graduated: { label: '已掌握', bg: '#e3f1df', fg: '#2b6427', sym: '●' },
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
  const { taskId } = useParams()
  if (query.error && !query.data) return <div className="p-4"><ErrorState message={query.error} /></div>
  if (!query.data) return <div className="p-4"><LoadingState rows={3} /></div>
  const grid: WordGrid = query.data
  if (grid.words.length === 0 || grid.rows.length === 0) {
    return <EmptyState title="暂无单词掌握明细" />
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] bg-[#faf7ef] px-4 py-2 text-[11.5px] text-[var(--ink-soft)]">
        {(['mastered', 'consolidating', 'tricky', 'not_started'] as const).map((st) => (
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
                  <Link to={`${base}/tasks/${taskId}/students/${row.studentId}`} className="block max-w-[120px] truncate hover:text-[var(--brand)]">
                    {row.displayName}
                  </Link>
                </td>
                {row.cells.map((st, ci) => {
                  const meta = WORD_CELL_META[row.current?.[ci] ?? st] ?? WORD_CELL_META.not_started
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
