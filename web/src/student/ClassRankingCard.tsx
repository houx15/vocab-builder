import { useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../components/Icon'
import { lessonPoseUrl, type SproutKind } from '../lib/sprout'
import type { TaskRanking, WeeklyRanking } from './pupilData'

type BoardTab = 'unit' | 'weekly'
const BOARD_TABS: readonly BoardTab[] = ['unit', 'weekly']

/**
 * Prominent Home ranking card (Version B: two leaves to turn — 单元正确率 & 本周新词).
 * - Strictly driven by the single GET /me/pupil-home payload (zero extra requests).
 * - Never renders when both boards are disabled (`rankEnabled === false`).
 * - Waiting state (`rankEnabled && !visible`) invites the child without leaking peer ranks or counts.
 * - Uses server `isMe` boolean to mark the pupil (safe under duplicate nicknames & ties).
 * - Zero coloured left-edge bars anywhere.
 */
export function ClassRankingCard({
  unitRanking,
  unitTitle,
  weeklyRanking,
  displayName,
  sproutKind,
  variant = 'side',
  onOpenUnitTask,
}: {
  unitRanking: TaskRanking | null
  unitTitle: string
  weeklyRanking: WeeklyRanking | null
  displayName: string
  sproutKind: SproutKind
  variant?: 'side' | 'phone'
  onOpenUnitTask?: () => void
}) {
  const unitEnabled = Boolean(unitRanking && (unitRanking.rankEnabled ?? unitRanking.visible))
  const weeklyEnabled = Boolean(weeklyRanking && (weeklyRanking.rankEnabled ?? weeklyRanking.visible))

  const [picked, setPicked] = useState<BoardTab | null>(null)
  const tabRefs = useRef<Record<BoardTab, HTMLButtonElement | null>>({ unit: null, weekly: null })

  if (!unitEnabled && !weeklyEnabled) return null

  const defaultTab: BoardTab =
    unitEnabled && weeklyEnabled
      ? !unitRanking?.visible && weeklyRanking?.visible
        ? 'weekly'
        : 'unit'
      : unitEnabled
        ? 'unit'
        : 'weekly'

  const activeTab: BoardTab =
    picked === 'unit' && unitEnabled
      ? 'unit'
      : picked === 'weekly' && weeklyEnabled
        ? 'weekly'
        : defaultTab

  const bothEnabled = unitEnabled && weeklyEnabled
  const shortUnit = unitTitle.split(/\s+/).slice(0, 2).join(' ')
  const compact = variant === 'phone'

  const onBoardTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: BoardTab) => {
    const idx = BOARD_TABS.indexOf(current)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % BOARD_TABS.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + BOARD_TABS.length) % BOARD_TABS.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = BOARD_TABS.length - 1
    if (nextIdx === -1) return
    e.preventDefault()
    const next = BOARD_TABS[nextIdx]
    setPicked(next)
    tabRefs.current[next]?.focus()
  }

  return (
    <section
      className={`rank-card-v2 ${compact ? 'is-phone' : ''}`}
      data-testid="class-ranking-card"
      data-rank-tab={activeTab}
      aria-label="班级小榜"
    >
      <div className="rank-head-v2">
        <div className="rank-head-top">
          <span className="rank-head-title">
            <Icon name="laurel" size={16} className="text-[#a47510]" />
            <span>{bothEnabled ? '班级小榜' : activeTab === 'unit' ? '单元正确率' : '本周新词'}</span>
          </span>
          {activeTab === 'unit' && shortUnit ? (
            <span className="rank-head-sub">{shortUnit}</span>
          ) : null}
        </div>

        {bothEnabled && (
          <div className="rank-leaf-tabs" role="tablist" aria-label="榜单切换">
            <button
              ref={(el) => { tabRefs.current.unit = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'unit'}
              tabIndex={activeTab === 'unit' ? 0 : -1}
              className={`rank-leaf-tab ${activeTab === 'unit' ? 'active' : ''}`}
              onClick={() => setPicked('unit')}
              onKeyDown={(e) => onBoardTabKeyDown(e, 'unit')}
            >
              单元正确率
            </button>
            <button
              ref={(el) => { tabRefs.current.weekly = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'weekly'}
              tabIndex={activeTab === 'weekly' ? 0 : -1}
              className={`rank-leaf-tab ${activeTab === 'weekly' ? 'active' : ''}`}
              onClick={() => setPicked('weekly')}
              onKeyDown={(e) => onBoardTabKeyDown(e, 'weekly')}
            >
              本周新词
            </button>
          </div>
        )}
      </div>

      <div className="rank-body-v2">
        {activeTab === 'unit' && unitRanking ? (
          <UnitBoardBody
            ranking={unitRanking}
            displayName={displayName}
            sproutKind={sproutKind}
            compact={compact}
            onOpenUnitTask={onOpenUnitTask}
          />
        ) : weeklyRanking ? (
          <WeeklyBoardBody
            ranking={weeklyRanking}
            displayName={displayName}
            sproutKind={sproutKind}
            compact={compact}
          />
        ) : null}
      </div>
    </section>
  )
}

function UnitBoardBody({
  ranking,
  displayName,
  sproutKind,
  compact,
  onOpenUnitTask,
}: {
  ranking: TaskRanking
  displayName: string
  sproutKind: SproutKind
  compact: boolean
  onOpenUnitTask?: () => void
}) {
  if (!ranking.visible) {
    const threshold = ranking.threshold || 3
    return (
      <div className={`rank-wait-box ${compact ? 'is-phone' : ''}`} data-rank-state="waiting">
        <img
          src={lessonPoseUrl(sproutKind, 'glad')}
          alt=""
          width={compact ? 40 : 48}
          height={compact ? 40 : 48}
          className="rank-wait-art"
          draggable={false}
        />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-bold text-ink">
            {ranking.accuracy != null ? `你的正确率 ${Math.round(ranking.accuracy)}%` : `满 ${threshold} 人完成后开榜`}
          </div>
          {ranking.accuracy != null && (
            <div className="mt-0.5 text-xs text-[var(--ink-soft)]">满 {threshold} 人完成后开榜</div>
          )}
        </div>
        {ranking.accuracy == null && onOpenUnitTask && (
          <button type="button" onClick={onOpenUnitTask} className="pupil-note-btn primary !min-h-[32px] !px-3 !text-xs">
            去测验
          </button>
        )}
      </div>
    )
  }

  const top = ranking.top.slice(0, 3)
  const rowIsMe = (row: TaskRanking['top'][number]) =>
    row.isMe === true || (row.isMe === undefined && ranking.place === row.place && row.nickname === displayName)
  const inTop = top.some(rowIsMe)
  const delta = ranking.change != null ? Math.round(ranking.change) : null

  if (compact) {
    return (
      <div data-rank-state="open">
        <ol className="rank-podium-grid">
          {top.map((row, idx) => {
            const isMe = rowIsMe(row)
            return (
              <li key={`${row.place}-${idx}`} className={`rank-podium-cell ${isMe ? 'me' : ''}`}>
                <span className={`ranking-medal ${isMe ? 'place-me' : `place-${Math.min(3, row.place)}`}`}>{row.place}</span>
                <div className="mt-1 truncate text-xs font-bold text-ink">
                  {isMe ? `${row.nickname}(你)` : row.nickname}
                </div>
                <div className="font-display text-[13px] font-bold text-[var(--brand)] tabular-nums">
                  {Math.round(row.accuracy)}%
                  {isMe && delta != null && delta > 0 && (
                    <span className="ml-1 text-[10.5px] font-bold text-[#2f6c2a]">+{delta}%</span>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
        {!inTop && ranking.place != null && ranking.accuracy != null && (
          <div className="rank-me-strip">
            <span className="ranking-medal place-me">{ranking.place}</span>
            <span className="min-w-0 flex-1 truncate font-bold text-[var(--brand)]">你（{displayName}）</span>
            {delta != null && delta > 0 && <span className="rank-delta-pill">+{delta}%</span>}
            <span className="font-display font-bold text-[var(--brand)] tabular-nums">{Math.round(ranking.accuracy)}%</span>
          </div>
        )}
      </div>
    )
  }

  return (
    <div data-rank-state="open">
      <ol className="ranking-list">
        {top.map((row, idx) => {
          const isMe = rowIsMe(row)
          return (
            <li key={`${row.place}-${idx}`} className={`ranking-row ${isMe ? 'me' : ''}`}>
              <span className={`ranking-medal ${isMe ? 'place-me' : `place-${Math.min(3, row.place)}`}`}>{row.place}</span>
              <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                {isMe ? `你（${row.nickname}）` : row.nickname}
              </span>
              {isMe && delta != null && delta > 0 && (
                <span className="rank-delta-pill">+{delta}%</span>
              )}
              <span className="font-display font-bold text-ink tabular-nums">{Math.round(row.accuracy)}%</span>
            </li>
          )
        })}
      </ol>

      {!inTop && ranking.place != null && ranking.accuracy != null && (
        <div className="ranking-me-row">
          <span className="ranking-medal place-me">{ranking.place}</span>
          <span className="min-w-0 flex-1 truncate font-bold text-[var(--brand)]">你（{displayName}）</span>
          {delta != null && delta > 0 && <span className="rank-delta-pill">+{delta}%</span>}
          <span className="font-display font-bold text-[var(--brand)] tabular-nums">{Math.round(ranking.accuracy)}%</span>
        </div>
      )}
    </div>
  )
}

function WeeklyBoardBody({
  ranking,
  displayName,
  sproutKind,
  compact,
}: {
  ranking: WeeklyRanking
  displayName: string
  sproutKind: SproutKind
  compact: boolean
}) {
  if (!ranking.visible) {
    const threshold = ranking.threshold || 3
    return (
      <div className={`rank-wait-box ${compact ? 'is-phone' : ''}`} data-rank-state="waiting">
        <img
          src={lessonPoseUrl(sproutKind, 'glad')}
          alt=""
          width={compact ? 40 : 48}
          height={compact ? 40 : 48}
          className="rank-wait-art"
          draggable={false}
        />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-bold text-ink">
            {ranking.myWords > 0 ? `本周已收 ${ranking.myWords} 个新词` : `满 ${threshold} 人学新词后开榜`}
          </div>
          {ranking.myWords > 0 && (
            <div className="mt-0.5 text-xs text-[var(--ink-soft)]">满 {threshold} 人学新词后开榜</div>
          )}
        </div>
      </div>
    )
  }

  const top = ranking.top.slice(0, 3)
  const inTop = top.some((r) => r.isMe)
  const maxWords = Math.max(1, ...top.map((r) => r.words))
  const delta = ranking.deltaFromLastWeek

  if (compact) {
    return (
      <div data-rank-state="open">
        <ol className="rank-podium-grid">
          {top.map((row, idx) => (
            <li key={`${row.place}-${idx}`} className={`rank-podium-cell ${row.isMe ? 'me' : ''}`}>
              <span className={`ranking-medal ${row.isMe ? 'place-me' : `place-${Math.min(3, row.place)}`}`}>{row.place}</span>
              <div className="mt-1 truncate text-xs font-bold text-ink">
                {row.isMe ? `${row.nickname}(你)` : row.nickname}
              </div>
              <div className="font-display text-[13px] font-bold text-[var(--brand)] tabular-nums">
                {row.words} 词
                {row.isMe && delta > 0 && <span className="ml-1 text-[10.5px] font-bold text-[#2f6c2a]">+{delta}</span>}
              </div>
            </li>
          ))}
        </ol>
        {!inTop && (
          <div className="rank-me-strip">
            {ranking.myPlace != null ? (
              <span className="ranking-medal place-me">{ranking.myPlace}</span>
            ) : (
              <span className="ranking-medal place-2">-</span>
            )}
            <span className="min-w-0 flex-1 truncate font-bold text-[var(--brand)]">你（{displayName}）</span>
            {delta > 0 && <span className="rank-delta-pill">+{delta}</span>}
            <span className="font-display font-bold text-[var(--brand)] tabular-nums">{ranking.myWords} 词</span>
          </div>
        )}
      </div>
    )
  }

  return (
    <div data-rank-state="open">
      <ol className="ranking-list">
        {top.map((row, idx) => (
          <li key={`${row.place}-${idx}`} className={`ranking-row ${row.isMe ? 'me' : ''}`}>
            <span className={`ranking-medal ${row.isMe ? 'place-me' : `place-${Math.min(3, row.place)}`}`}>{row.place}</span>
            <span className="min-w-0 shrink-0 font-semibold text-ink">
              {row.isMe ? `你（${row.nickname}）` : row.nickname}
            </span>
            <span className="rank-word-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(12, Math.round((row.words / maxWords) * 100))}%` }} />
            </span>
            {row.isMe && delta > 0 && <span className="rank-delta-pill">+{delta}</span>}
            <span className="shrink-0 font-display font-bold text-ink tabular-nums">{row.words} 词</span>
          </li>
        ))}
      </ol>

      {!inTop && (
        <div className="ranking-me-row">
          {ranking.myPlace != null ? (
            <span className="ranking-medal place-me">{ranking.myPlace}</span>
          ) : (
            <span className="ranking-medal place-2">-</span>
          )}
          <span className="min-w-0 flex-1 truncate font-bold text-[var(--brand)]">你（{displayName}）</span>
          {delta > 0 && <span className="rank-delta-pill">+{delta}</span>}
          <span className="font-display font-bold text-[var(--brand)] tabular-nums">{ranking.myWords} 词</span>
        </div>
      )}
    </div>
  )
}
