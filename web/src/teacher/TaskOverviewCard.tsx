import { Link, useNavigate } from 'react-router-dom'
import { MODULE_META, ProgressBar, StatusChip } from '../components/DesignPrimitives'
import { Icon } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { fmtDue, fmtPct, taskHeading, uniqueModules } from './taskFormat'
import type { TaskCard } from './types'

export interface TaskOverviewCardProps {
  task: TaskCard
  idx: ContentIndex | null | undefined
  tz?: string
  base: string
  /** Hide the class/pupil target chip when already inside that class or pupil page. */
  hideTarget?: boolean
  /** Render as a single pupil's perspective (e.g. on StudentDetailPage). */
  pupilMode?: boolean
  studentId?: string
}

const MAX_SHOWN_UNFINISHED = 6

export function taskTitleAndParts(task: TaskCard, idx: ContentIndex | null | undefined): { title: string; parts: string } {
  if (task.weakWordCount) {
    return {
      title: '个性化听写',
      parts: `每人最多 ${task.weakWordCount} 词`,
    }
  }
  const { title } = taskHeading(idx, task.units)
  const mods = uniqueModules(task.units)
  const parts = mods.map((m) => MODULE_META[m].label).join(' · ')
  return { title, parts }
}

/**
 * Single unified task card used on 学情, 历史任务, 班级, and 学生详情.
 * - Class tasks and pupil tasks share one shape.
 * - Clicking the card opens task detail; class / pupil chips open their own pages.
 * - Done tasks are NEVER styled red, even when due today or past due.
 * - Overflow count after unfinished pupil chips reads `还有 N 人`.
 */
export function TaskOverviewCard({
  task,
  idx,
  tz = 'Asia/Shanghai',
  base,
  hideTarget = false,
  pupilMode = false,
  studentId,
}: TaskOverviewCardProps) {
  const nav = useNavigate()
  const { title, parts } = taskTitleAndParts(task, idx)
  const due = fmtDue(task.dueAt, tz)
  // A desk response is a snapshot. Never mix its period with a different local day.
  if (task.period === 'active' && due.past) {
    Object.assign(due, { text: '未截止', short: '未截止', past: false, urgent: false })
  } else if ((task.period === 'recent' || task.period === 'past') && !due.past) {
    Object.assign(due, { text: '已截止', short: '已截止', past: true })
  }
  const own = pupilMode ? task.own : undefined
  const accuracy = own ? own.accuracy : task.accuracy
  const allDone = own ? !!own.completedAt : task.total > 0 && task.done >= task.total
  const isSinglePupil = pupilMode || (!task.groupId && task.total === 1)
  const singlePupil = own ?? (!task.groupId && task.pupils?.length === 1 ? task.pupils[0] : null)
  const showUrgent = !allDone && !task.cancelledAt && due.urgent && !due.past
  const showOverdue = !allDone && !task.cancelledAt && due.past

  const unfinishedPupils = (task.pupils ?? []).filter((p) => !p.completedAt)
  const unfinishedTotal = task.pupils
    ? unfinishedPupils.length
    : Math.max(0, task.total - task.done)
  const shownPupils = unfinishedPupils.slice(0, MAX_SHOWN_UNFINISHED)
  const remainingCount = Math.max(0, unfinishedTotal - shownPupils.length)

  const detailUrl = `${base}/tasks/${task.id}` + (studentId ? `/students/${studentId}` : '')

  const onCardClick = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('a, button')) return
    nav(detailUrl)
  }

  const dueDisplay = due.past
    ? due.text
    : due.short === '今天截止' || due.short === '明天截止'
      ? due.short
      : due.text

  const rightStatusText = isSinglePupil
    ? allDone
      ? '已打卡'
      : (own ? own.started ?? own.done > 0 : task.inProgress > 0)
        ? '进行中'
        : '未开始'
    : `${task.done}/${task.total} 已打卡`

  return (
    <article
      onClick={onCardClick}
      className={`t-task-card interactive ${showUrgent ? 'urgent-border' : ''}`}
      data-task-id={task.id}
    >
      <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={detailUrl}
              className="min-w-0 break-words font-word text-[16px] font-bold leading-snug text-ink hover:text-[var(--brand)]"
            >
              {title}
            </Link>

            {!hideTarget && task.groupId && task.groupName && (
              <Link
                to={`${base}/groups/${task.groupId}`}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--brand-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--brand)] hover:brightness-95"
              >
                <span className="min-w-0 truncate">{task.groupName}</span>
                <span className="shrink-0 opacity-75 tabular-nums">· {task.total} 人</span>
              </Link>
            )}

            {!hideTarget && !task.groupId && singlePupil && (
              <Link
                to={`${base}/students/${singlePupil.studentId}`}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--bg-deep)] px-2.5 py-0.5 text-xs font-semibold text-ink hover:bg-[#e7e0cf]"
              >
                <span className="min-w-0 truncate">{singlePupil.name}</span>
                <span className="shrink-0 opacity-75">· 个人</span>
              </Link>
            )}

            {!hideTarget && !task.groupId && !singlePupil && (
              <span className="rounded-full bg-[var(--bg-deep)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
                指定 {task.total} 人
              </span>
            )}

            {task.pendingMark > 0 && (
              <StatusChip tone="prog" icon="photo-check" className="tabular-nums">
                {task.pendingMark} 待复核
              </StatusChip>
            )}
            {task.cancelledAt && <StatusChip tone="idle">已撤回</StatusChip>}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
            <span
              className={`inline-flex items-center gap-1 whitespace-nowrap ${
                showUrgent || showOverdue ? 'font-semibold text-[var(--terra-ink)]' : ''
              }`}
            >
              <Icon name="calendar" size={13} />
              {dueDisplay}
            </span>
            {parts && <span>{parts}</span>}
          </div>
        </div>
      </div>

      {/* Metrics well */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl bg-[#f8f5ec] px-3 py-2.5">
        <div className="min-w-0">
          <ProgressBar
            done={singlePupil?.done ?? task.done}
            inProgress={singlePupil ? 0 : task.inProgress}
            total={singlePupil?.total ?? task.total}
            label={`${title} 打卡进度`}
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
            {isSinglePupil && singlePupil && singlePupil.total > 0 && (
              <span>
                <b className="text-ink">
                  {singlePupil.done}/{singlePupil.total}
                </b>{' '}
                {task.weakWordCount ? '份' : '板块'}
              </span>
            )}
            {accuracy != null ? (
              <span>
                {isSinglePupil ? '正确率' : '平均正确率'}{' '}
                <b className="text-ink">{fmtPct(accuracy)}</b>
              </span>
            ) : (
              <span className="text-[var(--ink-muted)]">还没有成绩</span>
            )}
          </div>
        </div>

        <div
          className={`whitespace-nowrap text-right font-display text-[15px] font-bold tabular-nums ${
            (singlePupil?.done ?? task.done) > 0 ? 'text-[var(--brand)]' : 'text-[var(--ink-muted)]'
          }`}
        >
          {rightStatusText}
        </div>
      </div>

      {/* Unfinished pupils (class / multi-pupil tasks only) */}
      {!isSinglePupil && unfinishedTotal > 0 && !task.cancelledAt && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-dashed border-[var(--line)] pt-2.5">
          <span className="text-xs font-semibold text-[var(--ink-muted)] tabular-nums">
            未完成（{unfinishedTotal} 人）
          </span>
          {shownPupils.map((p) => (
            <Link
              key={p.studentId}
              to={`${base}/students/${p.studentId}`}
              className="inline-flex items-center rounded-full bg-[var(--terra-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--terra-ink)] hover:brightness-95"
            >
              {p.name}
            </Link>
          ))}
          {remainingCount > 0 && (
            <Link
              to={detailUrl}
              className="ml-0.5 text-xs font-semibold text-[var(--brand)] hover:underline tabular-nums"
            >
              还有 {remainingCount} 人 →
            </Link>
          )}
        </div>
      )}
    </article>
  )
}
