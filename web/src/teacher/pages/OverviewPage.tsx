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
  setStudentCheckin,
  useContentIndex,
  useGroups,
  useStudents,
  useTasks,
  useTeacherBase,
  type TaskPeriodQuery,
} from '../data'
import { addDays, dateInTz, fmtDue, fmtPct, fmtTodayHeading, taskHeading, uniqueModules } from '../taskFormat'
import type { TaskCard } from '../types'

type PeriodKey = 'active' | 'last7' | 'last30' | 'all'

export function OverviewPage() {
  const base = useTeacherBase()
  const nav = useNavigate()
  const [period, setPeriod] = useState<PeriodKey>('active')
  const [now] = useState(() => new Date())
  const [groupId, setGroupId] = useState<string>('')
  const [checkinOpen, setCheckinOpen] = useState(false)
  const [checkinBusy, setCheckinBusy] = useState<string | null>(null)
  const [checkinErr, setCheckinErr] = useState<string | null>(null)

  const query = useMemo<TaskPeriodQuery>(() => {
    const today = dateInTz(now)
    if (period === 'active') return { scope: 'active' }
    if (period === 'last7') return { from: addDays(today, -7), to: addDays(today, -1) }
    if (period === 'last30') return { from: addDays(today, -30), to: today }
    return { scope: 'all' }
  }, [period, now])

  const tasksQ = useTasks(query)
  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const idxQ = useContentIndex()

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
    return (overview?.inactive ?? []).flatMap(({ studentId, missedDays, neverStarted }) => {
      const student = studentMap.get(studentId)
      if (!student || (groupId && !student.groupIds.includes(groupId))) return []
      return [{ student, missedDays, neverStarted }]
    })
  }, [overview, studentMap, groupId])

  const stats = useMemo(() => {
    let urgentNotStarted = 0
    let pendingMark = 0
    let closedTotal = 0
    let closedOnTime = 0
    let closedCount = 0
    let firstPendingTaskId: string | null = null
    let firstUrgentTaskId: string | null = null
    const nowMs = now.getTime()
    for (const t of visibleTasks) {
      const due = fmtDue(t.dueAt, tz)
      if (due.urgent && !t.cancelledAt) {
        urgentNotStarted += t.notStarted
        if (!firstUrgentTaskId && t.notStarted > 0) firstUrgentTaskId = t.id
      }
      pendingMark += t.pendingMark
      if (t.dueAt && new Date(t.dueAt).getTime() <= nowMs && !t.cancelledAt) {
        closedCount++
        closedTotal += t.total
        closedOnTime += t.onTime
      }
      if (!firstPendingTaskId && t.pendingMark > 0) firstPendingTaskId = t.id
    }
    const onTimeRate = closedCount > 0 && closedTotal > 0 ? Math.round((closedOnTime / closedTotal) * 100) : null
    return {
      urgentNotStarted,
      pendingMark: groupId ? pendingMark : (overview?.pendingMark ?? pendingMark),
      onTimeRate,
      closedCount,
      firstPendingTaskId,
      firstUrgentTaskId,
    }
  }, [visibleTasks, groupId, overview, tz, now])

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
              {visibleStudents.length > 0 && (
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

        <div className="flex items-center gap-2.5">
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
        <div className="mb-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" role="toolbar" aria-label="按班级筛选">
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

      {tasksQ.error && !overview ? (
        <ErrorState message={tasksQ.error} onRetry={() => setPeriod((p) => p)} />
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
          {/* 3-second attention strip */}
          <section className="t-att-grid" aria-label="关键提醒">
            {stats.urgentNotStarted > 0 ? (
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
                  <div className="text-[21px] font-bold leading-none text-[var(--terra-ink)] tabular-nums">{stats.urgentNotStarted} 人</div>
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

            <button
              type="button"
              disabled={!stats.firstPendingTaskId}
              onClick={() => stats.firstPendingTaskId && nav(`${base}/tasks/${stats.firstPendingTaskId}?filter=review`)}
              className={`t-att-card review ${stats.firstPendingTaskId ? 'interactive' : ''}`}
            >
              <span className="t-att-ico">
                <Icon name="photo-check" size={20} />
              </span>
              <div className="min-w-0">
                <div className="text-[21px] font-bold leading-none text-[var(--sun-ink)] tabular-nums">{stats.pendingMark} 份</div>
                <div className="mt-1 text-[12.5px] text-[var(--ink-soft)]">听写待复核</div>
              </div>
              {stats.firstPendingTaskId && (
                <span className="ml-auto hidden items-center gap-0.5 text-[12.5px] font-semibold text-[var(--sun-ink)] sm:inline-flex">
                  去批改 <Icon name="arrow-right" size={13} />
                </span>
              )}
            </button>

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
          </section>

          {/* Main 2-column grid */}
          <section className="t-overview-grid">
            <div>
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

            {/* Right column: weak words + 3+ days inactive */}
            <aside className="flex flex-col gap-3.5">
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
                    {overview.weakWords.slice(0, 6).map((w) => {
                      const ratio = w.attempts > 0 ? Math.min(100, Math.round((w.errors / w.attempts) * 100)) : 0
                      return (
                        <li key={`${w.unitId}:${w.wordId}`} className="py-2 first:pt-0 last:pb-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <div className="min-w-0 truncate">
                              <span className="font-word text-[15.5px] font-bold text-ink">{w.word}</span>
                              <span className="ml-1.5 text-xs text-[var(--ink-soft)]">{w.meaning}</span>
                            </div>
                            <span className="shrink-0 text-xs font-bold text-[var(--terra-ink)] tabular-nums">
                              {w.errors}/{w.attempts} 错
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#f2ece0]">
                            <div className="h-full rounded-full bg-[#d6856c]" style={{ width: `${Math.max(ratio, 8)}%` }} />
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
                    <span className="text-xs text-[var(--ink-muted)]">3 天以上</span>
                  </div>
                  <ul className="divide-y divide-[#f0eadc]">
                    {inactiveList.slice(0, 5).map(({ student: s, missedDays, neverStarted }) => {
                      const clsName = s.groupIds[0] ? groupNameById.get(s.groupIds[0]) : undefined
                      return (
                        <li key={s.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold text-ink">{s.displayName}</div>
                            <div className="truncate text-xs text-[var(--ink-soft)]">
                              {clsName ? `${clsName} · ` : ''}{neverStarted ? `建号 ${missedDays} 天，尚未开始` : `${missedDays} 天未学`}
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
  // Only show red notStarted chips when the deadline is urgent (today/tomorrow/overdue).
  // Tasks with days left only surface pending marks or word mistakes.
  const shownAttention = task.attention.filter((a) =>
    a.pendingMark > 0 || a.errors > 0 || (due.urgent && a.notStarted),
  )

  return (
    <article className={`t-task-card ${due.urgent && task.notStarted > 0 ? 'urgent-border' : ''}`}>
      <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link to={`${base}/tasks/${task.id}`} className="font-word text-[16px] font-bold text-ink hover:text-[var(--brand)]">
              {title}
            </Link>
            <span className="rounded-full bg-[var(--bg-deep)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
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
        <div className="text-right font-display text-[15px] font-semibold text-[var(--brand)] tabular-nums whitespace-nowrap">
          {task.done}/{task.total} 完成
        </div>
      </div>

      {/* Attention row — only rendered when there is someone needing attention */}
      {shownAttention.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--line)] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--ink-muted)]">需关注</span>
            {shownAttention.map((a) => {
              const reason = a.pendingMark > 0 ? '待复核' : a.errors > 0 ? `错 ${a.errors} 词` : '未开始'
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
