import { DateField } from '../DateField'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ActionButton, EmptyState, ErrorState, LoadingState } from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { api, call } from '../../lib/api'
import {
  errMessage,
  invalidate,
  useContentIndex,
  useGroups,
  useStudents,
  useTasks,
  useTeacherBase,
  type TaskPeriodQuery,
} from '../data'
import { TaskOverviewCard } from '../TaskOverviewCard'
import type { TaskCard } from '../types'

const PAGE_LIMIT = 20

/**
 * 历史任务 (`/teacher/history`):
 * Uses `GET /tasks?view=history` with filters: groupId, studentId, assignedFrom/To, dueFrom/To,
 * incomplete, and cursor paging (加载更多).
 */
export function HistoryPage() {
  const base = useTeacherBase()
  const [params, setParams] = useSearchParams()

  const groupId = params.get('groupId') ?? ''
  const studentId = params.get('studentId') ?? ''
  const assignedFrom = params.get('assignedFrom') ?? ''
  const assignedTo = params.get('assignedTo') ?? ''
  const dueFrom = params.get('dueFrom') ?? ''
  const dueTo = params.get('dueTo') ?? ''
  const incomplete = params.get('incomplete') === '1'

  const [extraPages, setExtraPages] = useState<{ key: string; tasks: TaskCard[]; nextCursor?: string }>({
    key: '',
    tasks: [],
  })
  const [moreBusy, setMoreBusy] = useState(false)
  const [moreErr, setMoreErr] = useState<string | null>(null)

  const query = useMemo<TaskPeriodQuery>(
    () => ({
      view: 'history',
      limit: PAGE_LIMIT,
      ...(groupId ? { groupId } : {}),
      ...(studentId ? { studentId } : {}),
      ...(assignedFrom ? { assignedFrom } : {}),
      ...(assignedTo ? { assignedTo } : {}),
      ...(dueFrom ? { dueFrom } : {}),
      ...(dueTo ? { dueTo } : {}),
      ...(incomplete ? { incomplete: true } : {}),
    }),
    [groupId, studentId, assignedFrom, assignedTo, dueFrom, dueTo, incomplete],
  )
  const queryKey = JSON.stringify(query)

  const tasksQ = useTasks(query)
  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const idx = useContentIndex().data

  const groups = groupsQ.data?.items ?? []
  const students = studentsQ.data?.items ?? []
  const overview = tasksQ.data
  const tz = overview?.timezone ?? 'Asia/Shanghai'

  const appended = extraPages.key === queryKey ? extraPages : { key: queryKey, tasks: [], nextCursor: undefined }
  const allTasks = useMemo(() => {
    const first = overview?.tasks ?? []
    if (appended.tasks.length === 0) return first
    const seen = new Set(first.map((t) => t.id))
    return [...first, ...appended.tasks.filter((t) => !seen.has(t.id))]
  }, [overview, appended.tasks])

  const nextCursor = extraPages.key === queryKey ? extraPages.nextCursor : overview?.nextCursor

  const updateFilter = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (!v) next.delete(k)
      else next.set(k, v)
    }
    setExtraPages({ key: '', tasks: [] })
    setMoreErr(null)
    setParams(next, { replace: true })
  }

  const hasFilters = !!(groupId || studentId || assignedFrom || assignedTo || dueFrom || dueTo || incomplete)

  const loadMore = async () => {
    if (!nextCursor || moreBusy) return
    setMoreBusy(true)
    setMoreErr(null)
    try {
      const page = await call(api.GET('/tasks', { params: { query: { ...query, cursor: nextCursor } } }))
      setExtraPages((prev) => ({
        key: queryKey,
        tasks: prev.key === queryKey ? [...prev.tasks, ...page.tasks] : page.tasks,
        nextCursor: page.nextCursor,
      }))
    } catch (e) {
      setMoreErr(errMessage(e))
    } finally {
      setMoreBusy(false)
    }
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

      <header className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight text-ink">历史任务</h1>
        <Link to={`${base}/assign`} className="y-btn y-btn-primary">
          <Icon name="plus" size={16} />
          布置任务
        </Link>
      </header>

      {(groupsQ.error || studentsQ.error) && (
        <ErrorState message={groupsQ.error || studentsQ.error || '名单加载失败'} onRetry={() => invalidate('groups', 'students:all')} />
      )}
      {/* Filters card */}
      <section className="y-card mb-4 p-4" aria-label="筛选历史任务">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>班级</span>
            <select
              aria-label="按班级筛选"
              value={groupId}
              onChange={(e) => updateFilter({ groupId: e.target.value || null })}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-card px-2.5 text-sm font-medium text-ink"
            >
              <option value="">全部班级</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>学生</span>
            <select
              aria-label="按学生筛选"
              value={studentId}
              onChange={(e) => updateFilter({ studentId: e.target.value || null })}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-card px-2.5 text-sm font-medium text-ink"
            >
              <option value="">全部学生</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName}（{s.studentNumber}）
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>布置日期</span>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-1.5">
              <DateField
                aria-label="布置开始日期"
                value={assignedFrom}
                onChange={(e) => updateFilter({ assignedFrom: e.target.value || null })}
                className="h-9 min-w-0 rounded-xl border border-[var(--line-strong)] bg-card px-2 text-xs text-ink"
              />
              <DateField
                aria-label="布置结束日期"
                value={assignedTo}
                onChange={(e) => updateFilter({ assignedTo: e.target.value || null })}
                className="h-9 min-w-0 rounded-xl border border-[var(--line-strong)] bg-card px-2 text-xs text-ink"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>截止日期</span>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-1.5">
              <DateField
                aria-label="截止开始日期"
                value={dueFrom}
                onChange={(e) => updateFilter({ dueFrom: e.target.value || null })}
                className="h-9 min-w-0 rounded-xl border border-[var(--line-strong)] bg-card px-2 text-xs text-ink"
              />
              <DateField
                aria-label="截止结束日期"
                value={dueTo}
                onChange={(e) => updateFilter({ dueTo: e.target.value || null })}
                className="h-9 min-w-0 rounded-xl border border-[var(--line-strong)] bg-card px-2 text-xs text-ink"
              />
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
            <input
              type="checkbox"
              checked={incomplete}
              onChange={(e) => updateFilter({ incomplete: e.target.checked ? '1' : null })}
              className="h-4 w-4 accent-[var(--brand)]"
            />
            只看未完成
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={() =>
                updateFilter({
                  groupId: null,
                  studentId: null,
                  assignedFrom: null,
                  assignedTo: null,
                  dueFrom: null,
                  dueTo: null,
                  incomplete: null,
                })
              }
              className="text-xs font-semibold text-[var(--brand)] hover:underline"
            >
              清空筛选
            </button>
          )}
        </div>
      </section>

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
      ) : allTasks.length === 0 ? (
        <div className="y-card">
          <EmptyState
            icon="assign"
            title={hasFilters ? '没有符合条件的历史任务' : '还没有历史任务'}
            action={
              hasFilters ? (
                <ActionButton
                  variant="secondary"
                  onClick={() =>
                    updateFilter({
                      groupId: null,
                      studentId: null,
                      assignedFrom: null,
                      assignedTo: null,
                      dueFrom: null,
                      dueTo: null,
                      incomplete: null,
                    })
                  }
                >
                  清空筛选
                </ActionButton>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {allTasks.map((task) => (
            <TaskOverviewCard key={task.id} task={task} idx={idx} tz={tz} base={base} />
          ))}

          {moreErr && (
            <div role="alert" className="rounded-xl bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]">
              加载更多失败：{moreErr}
            </div>
          )}

          {nextCursor && (
            <div className="mt-2 flex justify-center">
              <ActionButton variant="secondary" disabled={moreBusy} onClick={() => void loadMore()}>
                {moreBusy ? '加载中…' : '加载更多'}
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
