import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ActionButton,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
  Segmented,

  StatusChip,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import {
  invalidate,
  useContentIndex,
  useMarkingQueue,
  useStudents,
  useTasks,
  useTeacherBase,
} from '../data'
import { fmtDateTime } from '../format'
import { serverNow } from '../../lib/serverClock'
import { addDays, dateInTz, fmtDue } from '../taskFormat'
import { TaskOverviewCard } from '../TaskOverviewCard'

/**
 * 学情 (Desk view): `GET /tasks?view=desk`.
 * Two sections only: 进行中 and 刚到期 (last 7 days), plus a quiet link to 历史任务 and 布置任务.
 * No global weak-word sidebar, no attention card grid, no period switcher.
 */
export function OverviewPage() {
  const base = useTeacherBase()
  const nav = useNavigate()
  const [queueOpen, setQueueOpen] = useState(false)
  const [queueTab, setQueueTab] = useState<'submitted' | 'published'>('submitted')

  const tasksQ = useTasks({ view: 'desk' })
  const studentsQ = useStudents()
  const idxQ = useContentIndex()
  const queueQ = useMarkingQueue(queueTab, queueOpen)

  useEffect(() => {
    if (!queueOpen || !queueQ.data?.items.some(p => p.marking === 'working')) return
    const timer = setInterval(() => { invalidate('markingQueue:'); invalidate('tasks:') }, 5000)
    return () => clearInterval(timer)
  }, [queueOpen, queueQ.data])

  const overview = tasksQ.data
  const students = studentsQ.data?.items ?? []
  const idx = idxQ.data
  const tz = overview?.timezone ?? 'Asia/Shanghai'

  useEffect(() => {
    const now = serverNow()
    const tomorrow = addDays(dateInTz(now, tz), 1)
    const timer = window.setTimeout(() => invalidate('tasks:'), Date.parse(tomorrow + 'T00:00:00+08:00') - now.getTime() + 1000)
    return () => window.clearTimeout(timer)
  }, [tz, overview])

  const { activeTasks, recentTasks } = useMemo(() => {
    const list = overview?.tasks ?? []
    const active = []
    const recent = []
    for (const t of list) {
      if (t.period === 'recent') {
        recent.push(t)
      } else if (t.period === 'active') {
        active.push(t)
      } else {
        // Fallback when period is absent
        const due = fmtDue(t.dueAt, tz)
        if (due.past) recent.push(t)
        else active.push(t)
      }
    }
    return { activeTasks: active, recentTasks: recent }
  }, [overview, tz])

  const pendingMark = overview?.pendingMark ?? 0
  const noStudentsYet = studentsQ.data != null && students.length === 0
  const noTasksYet = overview != null && activeTasks.length === 0 && recentTasks.length === 0

  return (
    <div>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight text-ink">学情</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
              variant="secondary"
              onClick={() => {
                setQueueTab('submitted')
                setQueueOpen(true)
              }}
            >
              <Icon name="photo-check" size={16} />
              {pendingMark ? `待复核 (${pendingMark})` : '听写'}
          </ActionButton>
          <Link to={`${base}/history`} className="y-btn y-btn-secondary">
            历史任务
            <Icon name="arrow-right" size={15} />
          </Link>
          <ActionButton variant="primary" onClick={() => nav(`${base}/assign`)}>
            <Icon name="plus" size={16} />
            布置任务
          </ActionButton>
        </div>
      </header>

      {/* Stale-data refresh warning */}
      {tasksQ.error && overview && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]"
        >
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
      ) : noTasksYet ? (
        <div className="y-card">
          <EmptyState
            icon="assign"
            title="暂无进行中或刚到期的任务"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <ActionButton variant="primary" onClick={() => nav(`${base}/assign`)}>
                  <Icon name="plus" size={16} />
                  布置任务
                </ActionButton>
                <Link to={`${base}/history`} className="y-btn y-btn-secondary">
                  查看历史任务
                </Link>
              </div>
            }
          />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {/* 进行中 */}
          <section aria-labelledby="sec-active-heading">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h2 id="sec-active-heading" className="flex items-center gap-2 text-[15.5px] font-bold text-ink">
                <span>进行中</span>
                <span className="y-chip y-chip-brand tabular-nums">{activeTasks.length}</span>
              </h2>
            </div>

            {activeTasks.length === 0 ? (
              <div className="y-card px-5 py-7 text-center text-sm text-[var(--ink-soft)]">
                当前没有进行中的任务
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {activeTasks.map((task) => (
                  <TaskOverviewCard key={task.id} task={task} idx={idx} tz={tz} base={base} />
                ))}
              </div>
            )}
          </section>

          {/* 刚到期（近 7 天） */}
          {recentTasks.length > 0 && (
            <section aria-labelledby="sec-recent-heading">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h2 id="sec-recent-heading" className="flex items-center gap-2 text-[15.5px] font-bold text-ink">
                  <span>刚到期</span>
                  <span className="y-chip y-chip-neutral tabular-nums">{recentTasks.length}</span>
                </h2>
                <span className="text-xs text-[var(--ink-muted)]">近 7 天</span>
              </div>

              <div className="flex flex-col gap-3">
                {recentTasks.map((task) => (
                  <TaskOverviewCard key={task.id} task={task} idx={idx} tz={tz} base={base} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Dictation marking queue drawer (accessible when pendingMark > 0) */}
      <Drawer
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        title="听写"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <Segmented<'submitted' | 'published'>
            label="批改状态"
            value={queueTab}
            onChange={setQueueTab}
            options={[
              { value: 'submitted', label: `待复核 (${pendingMark})` },
              { value: 'published', label: '已批改' },
            ]}
          />
        </div>
        {queueQ.error && queueQ.data && (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--terra-ink)]"
          >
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
                    {p.marking === 'waiting' ? '本周自动批改已用完' : <>{p.title} · {fmtDateTime(p.submittedAt)} 交卷</>}
                  </div>
                </div>
                <div className="flex max-w-[60%] flex-wrap justify-end gap-2">
                  {(p.appeals?.length || p.uncertain?.length) ? (
                    <>
                      {!!p.appeals?.length && <span className="self-center text-sm">{p.appeals.length} 处申诉</span>}
                      {p.appeals?.map(i=><Link key={i} className="y-btn y-btn-sm y-btn-primary" to={`${base}/dictation/review/${p.id}?word=${i}`}>{p.wordLabels?.[i] ?? `第 ${i+1} 题`}</Link>)}
                      {!!p.uncertain?.length && <span className="self-center text-sm">{p.uncertain.length} 处待确认</span>}
                      {p.uncertain?.map(i=><Link key={i} className="y-btn y-btn-sm y-btn-secondary" to={`${base}/dictation/review/${p.id}?word=${i}`}>{p.wordLabels?.[i] ?? `第 ${i+1} 题`}</Link>)}
                    </>
                  ) : p.marking === 'working' ? (
                    <span role="status" className="inline-flex items-center gap-1 text-sm text-ink-soft"><span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />批改中</span>
                  ) : (
                    <Link to={`${base}/dictation/review/${p.id}`} onClick={() => setQueueOpen(false)}
                      className={`y-btn y-btn-sm shrink-0 ${queueTab === 'submitted' ? 'y-btn-primary' : 'y-btn-secondary'}`}>
                      {p.marking === 'unreadable' ? '待重拍' : queueTab === 'submitted' ? '去批改' : '看结果'}
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Drawer>
    </div>
  )
}
