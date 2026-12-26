import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState, StatusChip } from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import {
  bookName,
  invalidate,
  useClassOverview,
  useContentIndex,
  useGroups,
  useTeacherBase,
} from '../data'
import { unitLabel } from '../taskFormat'
import { TaskOverviewCard } from '../TaskOverviewCard'

/**
 * 班级 (`/teacher/groups/:groupId`):
 * Uses `GET /groups/{id}/overview`.
 * - Class header + common books (with missing-book notice if none shared)
 * - 最近一次任务 (same TaskOverviewCard)
 * - 班级榜单 (ONE number only: 本周新掌握 N 词) + 整体薄弱词 (lives ONLY here)
 * - 学生列表 (whole card opens pupil detail; NO repeated `详情 →`)
 */
export function ClassPage() {
  const { groupId } = useParams()
  const base = useTeacherBase()
  const overviewQ = useClassOverview(groupId)
  const groupsQ = useGroups()
  const idx = useContentIndex().data

  const group = useMemo(
    () => (groupsQ.data?.items ?? []).find((g) => g.id === groupId) ?? null,
    [groupsQ.data, groupId],
  )
  const overview = overviewQ.data

  if (overviewQ.error && !overview) {
    return (
      <div>
        <Link
          to={`${base}/data`}
          className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline"
        >
          <Icon name="arrow-left" size={15} />
          学情
        </Link>
        <ErrorState
          message={overviewQ.errorStatus === 404 ? '找不到这个班级（可能已被删除）。' : overviewQ.error}
          onRetry={
            overviewQ.errorStatus === 404 || overviewQ.errorStatus === 403
              ? undefined
              : () => invalidate(`groups:overview:${groupId}`)
          }
        />
      </div>
    )
  }

  if (!overview) return <LoadingState rows={4} />

  const commonBookNames = overview.common.bookIds.map((bid) => bookName(idx, bid))
  const latestTask = overview.latest[0] ?? null
  const memberCount = overview.members.length
  const rankedMembers = overview.members.filter(m => m.place > 0).slice(0, 3)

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
          <h1 className="font-display text-[26px] font-bold leading-tight text-ink">
            {group?.name ?? '班级学情'}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--ink-soft)] tabular-nums">
            <span>{memberCount} 名学生</span>
            <span aria-hidden>·</span>
            <span>
              {commonBookNames.length > 0
                ? `共同教材：${commonBookNames.join('、')}`
                : '暂无共同教材'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to={`${base}/students?group=${encodeURIComponent(groupId ?? '')}`} className="y-btn y-btn-secondary">
            管理学生
          </Link>
          <Link to={`${base}/assign?group=${encodeURIComponent(groupId ?? '')}`} className="y-btn y-btn-primary">
            <Icon name="plus" size={16} />
            布置任务
          </Link>
        </div>
      </header>

      {overviewQ.error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]"
        >
          <span>刷新失败（{overviewQ.error}），以下为上次数据</span>
          <button
            type="button"
            onClick={() => invalidate(`groups:overview:${groupId}`)}
            className="y-btn y-btn-secondary y-btn-sm"
          >
            重试
          </button>
        </div>
      )}

      {/* Common book gap notice */}
      {overview.common.bookIds.length === 0 && overview.common.missing.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] px-4 py-3 text-xs text-[var(--terra-ink)]">
          <div className="min-w-0">
            <b className="text-[13px]">全班尚未共享同一本教材</b>
            <div className="mt-0.5 text-[var(--ink-soft)]">
              缺少教材学生：{overview.common.missing.map((m) => m.name).join('、')}
            </div>
          </div>
          <Link
            to={`${base}/students?group=${encodeURIComponent(groupId ?? '')}`}
            className="y-btn y-btn-secondary y-btn-sm shrink-0"
          >
            去学生页开通
          </Link>
        </div>
      )}

      {/* Latest task */}
      <section className="mb-5" aria-labelledby="class-latest-heading">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 id="class-latest-heading" className="text-[15.5px] font-bold text-ink">
            最近一次任务
          </h2>
          <Link
            to={`${base}/history?groupId=${encodeURIComponent(groupId ?? '')}`}
            className="text-xs font-semibold text-[var(--brand)] hover:underline"
          >
            全部班级任务 →
          </Link>
        </div>

        {latestTask ? (
          <TaskOverviewCard task={latestTask} idx={idx} base={base} hideTarget />
        ) : (
          <div className="y-card">
            <EmptyState
              icon="assign"
              title="这个班级还没有布置过任务"
              action={
                <Link to={`${base}/assign?group=${encodeURIComponent(groupId ?? '')}`} className="y-btn y-btn-primary">
                  <Icon name="plus" size={16} />
                  布置任务
                </Link>
              }
            />
          </div>
        )}
      </section>

      {/* Ranking (one number only) + Class weak words */}
      <section className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="y-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15.5px] font-bold text-ink">班级榜单</h2>
            <div className="flex items-center gap-1.5">
              <StatusChip tone="brand">本周新词</StatusChip>

            </div>
          </div>

          {rankedMembers.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--ink-muted)]">暂未开榜</p>
          ) : (
            <ul className="flex flex-col gap-1.5 tabular-nums">
              {rankedMembers.map((m) => {
                const medalBg =
                  m.place === 1
                    ? 'bg-[#f8de8b] text-[#7c560d]'
                    : m.place === 2
                      ? 'bg-[#e5e8e6] text-[#505b54]'
                      : m.place === 3
                        ? 'bg-[#f0d7be] text-[#7d4c23]'
                        : 'bg-[var(--bg-deep)] text-[var(--ink-soft)]'
                return (
                  <li key={m.studentId}>
                    <Link
                      to={`${base}/students/${m.studentId}`}
                      className={`flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-[#f4efe2] ${
                        m.place <= 3 ? 'bg-[#faf7ef]' : ''
                      }`}
                    >
                      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${medalBg}`}>
                        {m.place}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-bold text-ink">{m.name}</span>
                      <span className="shrink-0 font-bold text-[var(--brand)]">{m.newWords} 词</span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="mt-4 mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">单元正确率</h3>
            {overview.unitId && <span className="truncate text-xs text-[var(--ink-muted)]">{unitLabel(idx, overview.unitId).title}</span>}
          </div>
          {overview.unitRanking?.length ? (
            <ol className="flex flex-col gap-1.5 tabular-nums">
              {overview.unitRanking.map(m => (
                <li key={m.studentId}>
                  <Link to={`${base}/students/${m.studentId}`} className="flex items-center gap-3 rounded-xl bg-[#faf7ef] px-3 py-2">
                    <span className="w-6 text-center text-xs font-bold">{m.place}</span>
                    <span className="min-w-0 flex-1 truncate font-bold">{m.name}</span>
                    <span className="font-bold text-[var(--brand)]">{Math.round(m.accuracy)}%</span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : <p className="py-4 text-center text-xs text-[var(--ink-muted)]">暂未开榜</p>}
        </div>

        <div className="y-card p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-[15.5px] font-bold text-ink">整体薄弱词</h2>
            <span className="text-xs text-[var(--ink-muted)] tabular-nums">全班 {memberCount} 人统计</span>
          </div>

          {overview.weakWords.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--ink-muted)]">暂无高频薄弱词</p>
          ) : (
            <ul className="flex flex-col gap-3 tabular-nums">
              {overview.weakWords.slice(0, 8).map((w) => {
                const denom = Math.max(memberCount, 1)
                const pct = Math.min(100, Math.round((w.studentIds.length / denom) * 100))
                return (
                  <li key={`${w.unitId}:${w.wordId}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0 truncate">
                        <span className="font-word text-[15px] font-bold text-ink">{w.word}</span>
                        <span className="ml-1.5 text-xs text-[var(--ink-soft)]">{w.meaning}</span>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-[var(--terra-ink)]">
                        {w.studentIds.length}/{memberCount} 人错
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#f2ece0]">
                      <div className="h-full rounded-full bg-[#d6856c]" style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Class pupils — whole field clickable, NO repeated 详情 → */}
      <section aria-labelledby="class-pupils-heading">
        <div className="mb-2 flex items-center gap-2">
          <h2 id="class-pupils-heading" className="text-[15.5px] font-bold text-ink">
            学生列表
          </h2>
          <span className="y-chip y-chip-neutral tabular-nums">{memberCount} 人</span>
        </div>

        {overview.members.length === 0 ? (
          <div className="y-card">
            <EmptyState icon="students" title="这个班级还没有学生" />
          </div>
        ) : (
          <div className="y-card overflow-hidden">
            <div className="grid grid-cols-2 gap-px bg-[#f0eadc] sm:grid-cols-3 lg:grid-cols-5">
              {overview.members.map((m) => (
                <Link
                  key={m.studentId}
                  to={`${base}/students/${m.studentId}`}
                  className="flex flex-col justify-between gap-1 bg-card px-4 py-3 transition-colors hover:bg-[#faf7ef]"
                >
                  <span className="truncate font-bold text-ink">{m.name}</span>
                  <span className="text-xs text-[var(--ink-muted)] tabular-nums">
                    本周新掌握 {m.newWords} 词
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
