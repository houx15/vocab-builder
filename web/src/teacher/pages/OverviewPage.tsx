import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ActionButton,
  Drawer,
  EmptyState,
  ErrorState,
  FilterChip,
  LoadingState,
  ModuleChip,
  ProgressBar,
  Segmented,
  StatusChip,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import {
  errMessage,
  invalidate,
  setStudentCheckin,
  useContentIndex,
  useGroups,
  useMarkingQueue,
  useStudents,
  useTasks,
  useTeacherBase,
  type TaskPeriodQuery,
} from '../data'
import { fmtDateTime } from '../format'
import { addDays, dateInTz, fmtDue, fmtPct, fmtTodayHeading, taskHeading, uniqueModules } from '../taskFormat'
import type { TaskCard } from '../types'

type Period = 'active' | 'last7' | 'last30' | 'all'

export function OverviewPage() {
  const base = useTeacherBase()
  const nav = useNavigate()
  const [period, setPeriod] = useState<Period>('active')
  const [now] = useState(() => new Date())
  const [groupId, setGroupId] = useState<string>('')
  const [checkinOpen, setCheckinOpen] = useState(false)
  const [checkinBusy, setCheckinBusy] = useState<string | null>(null)
  const [checkinErr, setCheckinErr] = useState<string | null>(null)
  const [queueOpen, setQueueOpen] = useState(false)
  const [queueTab, setQueueTab] = useState<'submitted' | 'published'>('submitted')

  // Pass groupId directly to GET /tasks so weakWords follow BOTH class and period (Finding 9)
  const query = useMemo<TaskPeriodQuery>(() => {
    const today = dateInTz(now)
    const g = groupId ? { groupId } : {}
    if (period === 'active') return { ...g, scope: 'active' }
    if (period === 'last7') return { ...g, from: addDays(today, -7), to: addDays(today, -1) }
    if (period === 'last30') return { ...g, from: addDays(today, -30), to: today }
    return { ...g, scope: 'all' }
  }, [period, groupId, now])

  const tasksQ = useTasks(query)
  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const idxQ = useContentIndex()
  const queueQ = useMarkingQueue(queueTab, queueOpen)

  const overview = tasksQ.data
  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data])
  const idx = idxQ.data
  const tz = overview?.timezone ?? 'Asia/Shanghai'
  const todayYmd = dateInTz(now, tz)

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students])
  const groupNameById = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const checkedInSet = useMemo(() => new Set(overview?.checkedIn ?? []), [overview])

  const visibleTasks = useMemo(() => {
    const list = overview?.tasks ?? []
    const filtered = groupId ? list.filter((t) => t.groupId === groupId) : list
    return [...filtered].sort((a, b) => {
      const ta = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER
      const tb = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER
      return ta - tb
    })
  }, [overview, groupId])

  const visibleStudents = useMemo(() => {
    if (!groupId) return students
    return students.filter((s) => s.groupIds.includes(groupId))
  }, [students, groupId])

  const inactiveList = useMemo(() => {
    const list = overview?.inactive ?? []
    return list
      .map((item) => {
        const student = studentMap.get(item.studentId)
        return student ? { ...item, student } : null
      })
      .filter((x): x is NonNullable<typeof x> => !!x && (!groupId || x.student.groupIds.includes(groupId)))
  }, [overview, studentMap, groupId])

  const stats = useMemo(() => {
    let urgentNotStarted = 0
    let closedTotal = 0
    let closedOnTime = 0
    let closedUnfinished = 0
    let closedCount = 0
    let totalRecipients = 0
    let totalDone = 0
    let totalOnTime = 0
    let firstUrgentTaskId: string | null = null
    const nowMs = now.getTime()
    for (const t of visibleTasks) {
      const due = fmtDue(t.dueAt, tz)
      if (!t.cancelledAt) {
        totalRecipients += t.total
        totalDone += t.done
        totalOnTime += t.onTime
        if (due.urgent) {
          urgentNotStarted += t.notStarted
          if (!firstUrgentTaskId && t.notStarted > 0) firstUrgentTaskId = t.id
        }
        if (t.dueAt && new Date(t.dueAt).getTime() <= nowMs) {
          closedCount++
          closedTotal += t.total
          closedOnTime += t.onTime
          closedUnfinished += Math.max(0, t.total - t.done)
        }
      }
    }
    const onTimeRate = closedCount > 0 && closedTotal > 0 ? Math.round((closedOnTime / closedTotal) * 100) : null
    const periodUnfinished = Math.max(0, totalRecipients - totalDone)
    return {
      urgentNotStarted,
      // Global pendingMark across all papers (task papers + standalone + redo), Finding 4
      pendingMark: overview?.pendingMark ?? 0,
      onTimeRate,
      closedCount,
      closedOnTime,
      closedTotal,
      closedUnfinished,
      totalRecipients,
      totalDone,
      totalOnTime,
      periodUnfinished,
      firstUrgentTaskId,
    }
  }, [visibleTasks, overview, tz, now])

  const checkedInVisible = useMemo(
    () => visibleStudents.filter((s) => checkedInSet.has(s.id)).length,
    [visibleStudents, checkedInSet],
  )

  const toggleCheckin = async (studentId: string) => {
    if (checkinBusy) return
    setCheckinBusy(studentId)
    setCheckinErr(null)
    try {
      await setStudentCheckin(studentId, todayYmd, !checkedInSet.has(studentId))
    } catch (e) {
      setCheckinErr(errMessage(e))
    } finally {
      setCheckinBusy(null)
    }
  }

  const noStudentsYet = studentsQ.data != null && students.length === 0
  const isPastPeriod = period !== 'active'

  return (
    <div>
      {/* Header */}
      <header className="mb-3 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[24px] font-bold leading-tight tracking-tight text-ink">学情</h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--ink-soft)] tabular-nums">
              <span>{fmtTodayHeading(tz)}</span>
              {overview && (
                <>
                  <span aria-hidden>·</span>
                  <span>{visibleTasks.length} 项任务</span>
                </>
              )}
              {/* Only show check-in count once overview has loaded (avoid false 0/49 flash) */}
              {overview && visibleStudents.length > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <button
                    type="button"
                    onClick={() => setCheckinOpen(true)}
                    className="font-semibold text-[var(--brand)] underline-offset-4 hover:underline"
                  >
                    今日签到 {checkedInVisible}/{visibleStudents.length}
                  </button>
                </>
              )}
            </div>
          </div>

          <ActionButton variant="primary" size="sm" onClick={() => nav(`${base}/assign`)} className="shrink-0 lg:hidden">
            <Icon name="plus" size={15} />
            布置任务
          </ActionButton>
        </div>

        <div className="flex min-w-0 max-w-full items-center gap-2.5">
          <Segmented
            label="切换时段"
            value={period}
            onChange={setPeriod}
            options={[
              { value: 'active', label: '进行中' },
              { value: 'last7', label: '上周' },
              { value: 'last30', label: '近 30 天' },
              { value: 'all', label: '全部' },
            ]}
          />
          <ActionButton variant="primary" onClick={() => nav(`${base}/assign`)} className="hidden lg:inline-flex">
            <Icon name="plus" size={16} />
            布置任务
          </ActionButton>
        </div>
      </header>

      {/* Class filter pills — single horizontal row on phone */}
      {groups.length > 0 && (
        <div className="mb-3 flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" role="toolbar" aria-label="按班级筛选">
          <FilterChip active={!groupId} onClick={() => setGroupId('')} count={students.length}>
            全部班级
          </FilterChip>
          {groups.map((g) => (
            <FilterChip key={g.id} active={groupId === g.id} onClick={() => setGroupId(g.id)} count={g.memberCount}>
              {g.name}
            </FilterChip>
          ))}
        </div>
      )}

      {/* Stale-data refresh warning banner (Finding 10) */}
      {tasksQ.error && overview && (
        <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]">
          <span>刷新失败（{tasksQ.error}），以下为上次数据</span>
          <ActionButton size="sm" variant="secondary" onClick={() => invalidate('tasks:')}>
            重试
          </ActionButton>
        </div>
      )}

      {tasksQ.error && !overview ? (
        <ErrorState message={tasksQ.error} onRetry={() => invalidate('tasks:')} />
      ) : !overview ? (
        <LoadingState rows={3} />
      ) : noStudentsYet ? (
        <div className="y-card">
          <EmptyState
            icon="students"
            title="先添加你的第一批学生"
            detail="创建班级或录入学生账号后，即可布置任务并在这里查看完成情况。"
            action={
              <ActionButton variant="primary" onClick={() => nav(`${base}/students`)}>
                <Icon name="plus" size={16} />
                添加学生
              </ActionButton>
            }
          />
        </div>
      ) : (
        <>
          {/* 3-second attention strip (adapts cleanly for active vs past periods) */}
          <section className="t-att-grid" aria-label="关键提醒">
            {isPastPeriod ? (
              <div className="t-att-card calm">
                <span className="t-att-ico">
                  <Icon name="check-circle" size={20} />
                </span>
                <div className="min-w-0">
                  <div className="text-[20px] font-bold leading-none text-[var(--brand)] tabular-nums">
                    {stats.totalRecipients > 0 ? `${stats.totalOnTime}/${stats.totalRecipients}` : '0 项'}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">
                    {stats.totalRecipients > 0 ? '按时完成人次' : '该时段无任务'}
                  </div>
                </div>
              </div>
            ) : stats.urgentNotStarted > 0 ? (
              <button
                type="button"
                disabled={!stats.firstUrgentTaskId}
                onClick={() => stats.firstUrgentTaskId && nav(`${base}/tasks/${stats.firstUrgentTaskId}?filter=attention`)}
                className={`t-att-card urgent ${stats.firstUrgentTaskId ? 'interactive' : ''}`}
              >
                <span className="t-att-ico">
                  <Icon name="alert-dot" size={20} />
                </span>
                <div className="min-w-0">
                  <div className="text-[21px] font-bold leading-none text-[var(--terra-ink)] tabular-nums">{stats.urgentNotStarted} 人次</div>
                  <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">临期尚未开始</div>
                </div>
                {stats.firstUrgentTaskId && (
                  <span className="ml-auto hidden items-center gap-0.5 text-[12.5px] font-semibold text-[var(--terra-ink)] sm:inline-flex">
                    查看 <Icon name="arrow-right" size={13} />
                  </span>
                )}
              </button>
            ) : (
              <div className="t-att-card calm">
                <span className="t-att-ico">
                  <Icon name="check-circle" size={20} />
                </span>
                <div className="min-w-0">
                  <div className="text-[18px] font-bold leading-none text-[var(--brand)]">进展顺利</div>
                  <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">没有快到期的</div>
                </div>
              </div>
            )}

            {/* Global marking queue card (Finding 4: opens ALL pending & published papers including standalone & redo) */}
            <button
              type="button"
              onClick={() => {
                setQueueTab('submitted')
                setQueueOpen(true)
              }}
              className="t-att-card review interactive"
            >
              <span className="t-att-ico">
                <Icon name="photo-check" size={20} />
              </span>
              <div className="min-w-0">
                <div className="text-[21px] font-bold leading-none text-[var(--sun-ink)] tabular-nums">
                  {stats.pendingMark} 份
                  {tasksQ.error && <span className="ml-1 text-[11px] font-normal">(旧)</span>}
                </div>
                <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">听写待复核</div>
              </div>
              <span className="ml-auto hidden items-center gap-0.5 text-[12.5px] font-semibold text-[var(--sun-ink)] sm:inline-flex">
                {stats.pendingMark > 0 ? '去批改' : '批改记录'} <Icon name="arrow-right" size={13} />
              </span>
            </button>

            {isPastPeriod ? (
              <div className={`t-att-card hidden md:flex ${stats.periodUnfinished > 0 ? 'urgent' : 'calm'}`}>
                <span className="t-att-ico">
                  <Icon name={stats.periodUnfinished > 0 ? 'alert-dot' : 'check-circle'} size={20} />
                </span>
                <div className="min-w-0">
                  <div className={`text-[21px] font-bold leading-none tabular-nums ${stats.periodUnfinished > 0 ? 'text-[var(--terra-ink)]' : 'text-[var(--brand)]'}`}>
                    {stats.periodUnfinished} 人次
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">未完成</div>
                </div>
              </div>
            ) : (
              <div className="t-att-card calm hidden md:flex">
                <span className="t-att-ico">
                  <Icon name="check-circle" size={20} />
                </span>
                <div className="min-w-0">
                  <div className="text-[21px] font-bold leading-none text-[var(--brand)] tabular-nums">
                    {stats.onTimeRate != null ? `${stats.onTimeRate}%` : `${visibleTasks.length} 项`}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">
                    {stats.onTimeRate != null ? '按时完成率' : '进行中任务'}
                  </div>
                </div>
                {visibleTasks[0] && (
                  <Link
                    to={`${base}/reports/${visibleTasks[0].id}`}
                    className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--brand)] hover:underline"
                  >
                    报告 <Icon name="share" size={13} />
                  </Link>
                )}
              </div>
            )}
          </section>

          {/* Main 2-column grid */}
          <section className="t-overview-grid">
            <div className="min-w-0">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[15px] font-bold text-ink">
                  {period === 'active' ? '进行中的任务' : period === 'last7' ? '上周任务' : period === 'last30' ? '近 30 天任务' : '全部任务'}
                </h2>
              </div>

              {visibleTasks.length === 0 ? (
                <div className="y-card">
                  <EmptyState
                    icon="assign"
                    title={period === 'active' ? '当前没有进行中的任务' : '这一时期没有任务'}
                    action={
                      period === 'active' ? (
                        <ActionButton variant="primary" onClick={() => nav(`${base}/assign`)}>
                          <Icon name="plus" size={16} />
                          布置任务
                        </ActionButton>
                      ) : (
                        <ActionButton onClick={() => setPeriod('active')}>回到进行中</ActionButton>
                      )
                    }
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {visibleTasks.map((task) => (
                    <TaskOverviewCard key={task.id} task={task} idx={idx} tz={tz} base={base} />
                  ))}
                </div>
              )}
            </div>

            {/* Right column: weak words (scoped by class & period) + 好几天没学 */}
            <aside className="flex min-w-0 flex-col gap-3.5">
              <div className="y-card p-4">
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-[14.5px] font-bold text-ink">高频错词</h2>
                  {overview.weakWords.length > 0 && (
                    <span className="text-xs text-[var(--ink-muted)] tabular-nums">{overview.weakWords.length} 词</span>
                  )}
                </div>
                {overview.weakWords.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--ink-muted)]">暂无错词记录</p>
                ) : (
                  <ul className="divide-y divide-[#f0eadc]">
                    {overview.weakWords.map((w) => {
                      const ratio = w.attempts > 0 ? Math.min(100, Math.round((w.errors / w.attempts) * 100)) : 0
                      return (
                        <li key={`${w.unitId}:${w.wordId}`} className="py-2 first:pt-0 last:pb-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <div className="min-w-0 truncate">
                              <span className="font-word text-[15.5px] font-bold text-ink">{w.word}</span>
                              <span className="ml-1.5 text-xs text-[var(--ink-soft)]">{w.meaning}</span>
                            </div>
                            <span className="shrink-0 text-xs font-bold text-[var(--terra-ink)] tabular-nums">
                              错 {w.errors}/{w.attempts} 次
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#f2ece0]">
                            <div className="h-full rounded-full bg-[#d6856c]" style={{ width: `${ratio}%` }} />
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              {inactiveList.length > 0 && (
                <div className="y-card p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <h2 className="text-[14.5px] font-bold text-ink">好几天没学</h2>
                    <span className="text-xs text-[var(--ink-muted)] tabular-nums">{inactiveList.length} 人</span>
                  </div>
                  <ul className="divide-y divide-[#f0eadc]">
                    {inactiveList.slice(0, 6).map(({ student: s, missedDays, neverStarted }) => {
                      const clsName = s.groupIds[0] ? groupNameById.get(s.groupIds[0]) : undefined
                      return (
                        <li key={s.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold text-ink">{s.displayName}</div>
                            <div className="truncate text-xs text-[var(--ink-soft)] tabular-nums">
                              {clsName ? `${clsName} · ` : ''}
                              {missedDays} 天未学{neverStarted ? '（从未开始）' : ''}
                            </div>
                          </div>
                          <Link to={`${base}/students/${s.id}`} className="y-btn y-btn-secondary y-btn-sm shrink-0">
                            档案
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
            </aside>
          </section>
        </>
      )}

      {/* Global Dictation Marking Queue Drawer (Finding 4) */}
      <Drawer
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        title="听写批改队列"
        subtitle="包含单元听写、错词重听与独立听写卷"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <Segmented<'submitted' | 'published'>
            label="批改状态"
            value={queueTab}
            onChange={setQueueTab}
            options={[
              { value: 'submitted', label: `待批改 (${stats.pendingMark})` },
              { value: 'published', label: '已批改' },
            ]}
          />
          <Link to={`${base}/assign?mode=dictation`} onClick={() => setQueueOpen(false)} className="text-xs font-semibold text-[var(--brand)] hover:underline">
            + 按词布置听写
          </Link>
        </div>
        {queueQ.error && queueQ.data && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--terra-ink)]">
            <span>刷新失败（{queueQ.error}），以下为上次数据</span>
            <ActionButton size="sm" variant="secondary" onClick={() => invalidate('markingQueue:')}>
              重试
            </ActionButton>
          </div>
        )}
        {queueQ.error && !queueQ.data ? (
          <ErrorState message={queueQ.error} onRetry={() => invalidate('markingQueue:')} />
        ) : !queueQ.data ? (
          <LoadingState rows={3} />
        ) : queueQ.data.items.length === 0 ? (
          <EmptyState icon="photo-check" title={queueTab === 'submitted' ? '当前没有待批听写卷' : '还没有已批改记录'} />
        ) : (
          <ul className="divide-y divide-[#f0eadc]">
            {queueQ.data.items.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-bold text-ink">{p.displayName}</span>
                    {p.redoOf && <StatusChip tone="prog">错词重听</StatusChip>}
                    {p.taskIds.length === 0 && !p.redoOf && <StatusChip tone="neutral">独立卷</StatusChip>}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[var(--ink-soft)]">
                    {p.title} · {fmtDateTime(p.submittedAt)} 交卷
                  </div>
                </div>
                <Link
                  to={`${base}/dictation/review/${p.id}`}
                  onClick={() => setQueueOpen(false)}
                  className={`y-btn y-btn-sm shrink-0 ${queueTab === 'submitted' ? 'y-btn-primary' : 'y-btn-secondary'}`}
                >
                  {queueTab === 'submitted' ? '去复核' : '看结果'}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Drawer>

      {/* Check-in Drawer */}
      <Drawer
        open={checkinOpen}
        onClose={() => setCheckinOpen(false)}
        title="今日签到"
        subtitle={`${todayYmd} · 已签到 ${checkedInVisible}/${visibleStudents.length}`}
      >
        {checkinErr && <div className="mb-3"><ErrorState message={checkinErr} /></div>}
        {visibleStudents.length === 0 ? (
          <EmptyState title="暂无学生" />
        ) : (
          <ul className="divide-y divide-[#f0eadc]">
            {visibleStudents.map((s) => {
              const checked = checkedInSet.has(s.id)
              return (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-ink">{s.displayName}</div>
                    <div className="font-word text-xs text-[var(--ink-muted)]">{s.studentNumber}</div>
                  </div>
                  <ActionButton
                    size="sm"
                    variant={checked ? 'soft' : 'secondary'}
                    disabled={checkinBusy === s.id}
                    onClick={() => void toggleCheckin(s.id)}
                  >
                    {checked ? (
                      <>
                        <Icon name="check-circle" size={14} /> 已签到
                      </>
                    ) : (
                      '签到'
                    )}
                  </ActionButton>
                </li>
              )
            })}
          </ul>
        )}
      </Drawer>
    </div>
  )
}

function TaskOverviewCard({
  task,
  idx,
  tz,
  base,
}: {
  task: TaskCard
  idx: ReturnType<typeof useContentIndex>['data']
  tz: string
  base: string
}) {
  const { title, sub } = taskHeading(idx, task.units)
  const mods = uniqueModules(task.units)
  const due = fmtDue(task.dueAt, tz)
  const shownAttention = task.attention.filter((a) =>
    a.pendingMark > 0 || a.wrongWordCount > 0 || (due.urgent && a.notStarted),
  )

  return (
    <article className={`t-task-card ${due.urgent && task.notStarted > 0 ? 'urgent-border' : ''}`}>
      <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link to={`${base}/tasks/${task.id}`} className="min-w-0 break-words font-word text-[16px] font-bold text-ink hover:text-[var(--brand)]">
              {title}
            </Link>
            <span className="max-w-full truncate rounded-full bg-[var(--bg-deep)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
              {task.groupName ? `${task.groupName} · ${task.total} 人` : `指定 ${task.total} 人`}
            </span>
            {mods.map((m) => (
              <ModuleChip key={m} module={m} />
            ))}
            {task.pendingMark > 0 && (
              <StatusChip tone="prog" icon="photo-check" className="tabular-nums">
                {task.pendingMark} 待复核
              </StatusChip>
            )}
            {task.cancelledAt && <StatusChip tone="idle">已撤回</StatusChip>}
          </div>
          <div className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs ${due.urgent ? 'font-semibold text-[var(--terra-ink)]' : 'text-[var(--ink-soft)]'}`}>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <Icon name="calendar" size={13} />
              {due.text}
            </span>
            {shownAttention.length === 0 && sub && (
              <span className="text-[var(--ink-muted)]">· {sub}</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-1.5">
          <Link to={`${base}/reports/${task.id}`} className="y-btn y-btn-secondary y-btn-sm">
            <Icon name="share" size={13} />
            报告
          </Link>
          <Link to={`${base}/tasks/${task.id}`} className="y-btn y-btn-soft y-btn-sm">
            详情 <Icon name="arrow-right" size={13} />
          </Link>
        </div>
      </div>

      {/* Progress well */}
      <div className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-xl bg-[#f8f5ec] px-3 py-2">
        <div>
          <ProgressBar done={task.done} inProgress={task.inProgress} total={task.total} label={`${title} 完成进度`} />
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
            <span>
              <i className="mr-1 inline-block h-[7px] w-[7px] rounded-full bg-[var(--leaf)] align-[1px]" />
              已完成 <b className="text-ink">{task.done}</b>
            </span>
            <span>
              <i className="mr-1 inline-block h-[7px] w-[7px] rounded-full bg-[var(--sun)] align-[1px]" />
              进行中 <b className="text-ink">{task.inProgress}</b>
            </span>
            <span>
              <i className="mr-1 inline-block h-[7px] w-[7px] rounded-full bg-[var(--line-strong)] align-[1px]" />
              未开始 <b className="text-ink">{task.notStarted}</b>
            </span>
            {task.accuracy != null && (
              <span>
                正确率 <b className="text-ink">{fmtPct(task.accuracy)}</b>
              </span>
            )}
          </div>
        </div>
        <div className="whitespace-nowrap text-right font-display text-[15px] font-semibold text-[var(--brand)] tabular-nums">
          {task.done}/{task.total} 完成
        </div>
      </div>

      {/* Attention row — only rendered when there is someone needing attention */}
      {shownAttention.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--line)] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--ink-muted)]">需关注</span>
            {shownAttention.map((a) => {
              const reason = a.pendingMark > 0 ? '待复核' : a.wrongWordCount > 0 ? `错 ${a.wrongWordCount} 词` : '未开始'
              const tone = a.pendingMark > 0 ? 'prog' : 'warn'
              return (
                <Link key={a.studentId} to={`${base}/tasks/${task.id}?student=${a.studentId}`}>
                  <StatusChip tone={tone}>
                    {a.nickname} · {reason}
                  </StatusChip>
                </Link>
              )
            })}
          </div>
          {sub && <span className="text-xs text-[var(--ink-muted)]">{sub}</span>}
        </div>
      )}
    </article>
  )
}
