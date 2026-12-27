import { serverNow } from '../../lib/serverClock'
import { useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState } from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { isSproutKind, sproutImageUrl } from '../../lib/sprout'
import type { Pack } from '../../lib/content'
import {
  bookName,
  invalidate,
  useRecordingPacks,
  useContentIndex,
  useGroups,
  usePupilOverview,
  useRecordings,
  useStudentProgress,
  useTeacherBase,
} from '../data'
import { fmtDateTime, fmtSeconds, zhLabel } from '../format'
import { dateInTz, elapsed, unitLabel } from '../taskFormat'
import { TaskOverviewCard } from '../TaskOverviewCard'
import type { Recording, StudentProgressDetail } from '../types'
import { Empty, LoadError, Notice, Panel, TButton } from '../ui'
import { BooksPanel } from './BooksPanel'

function fmtTotalSeconds(seconds: number): string {
  if (!seconds || seconds <= 0) return '0 分钟'
  const mins = Math.max(1, Math.round(seconds / 60))
  if (mins < 60) return `${mins} 分钟`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`
}

interface WeakWordItem {
  key: string
  word: string
  meaning: string
  wrongCount: number
}

/**
 * 学生详情 (`/teacher/students/:studentId`):
 * Uses `GET /students/{id}/overview` (+ `useStudentProgress` for book list, recordings, and tricky word details).
 * - 来学天数, 累计学习, 总体单词掌握
 * - 打卡日历 (`打卡 N 天` equals the EXACT count of dark/completed days in the month)
 * - 需加强单词 (soft-red table)
 * - 任务 (heading `任务`, NOT `ta 的任务`; done tasks are NEVER red)
 */
export function StudentDetailPage() {
  const { studentId } = useParams()
  const base = useTeacherBase()
  const overviewQ = usePupilOverview(studentId)
  const progressQ = useStudentProgress(studentId)
  const groupsQ = useGroups()
  const idx = useContentIndex().data
  const [showMore, setShowMore] = useState(false)

  const detail = progressQ.data
  const overview = overviewQ.data
  const back = `${base}/students`

  const groupMap = useMemo(
    () => new Map((groupsQ.data?.items ?? []).map((g) => [g.id, g.name])),
    [groupsQ.data],
  )

  const errorStatus = overviewQ.errorStatus ?? progressQ.errorStatus
  const fatalErr = (!detail && progressQ.error) || (!overview && overviewQ.error)

  if (!detail || !overview) {
    if (fatalErr) {
      return (
        <div>
          <Link to={back} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline">
            <Icon name="arrow-left" size={15} />
            学生
          </Link>
          <ErrorState
            message={
              errorStatus === 404
                ? '找不到这个学生（可能已被删除）。'
                : errorStatus === 403
                  ? '没有权限查看该学生档案。'
                  : fatalErr
            }
            onRetry={
              errorStatus === 404 || errorStatus === 403
                ? undefined
                : () => invalidate(`progress:${studentId}`, `students:overview:${studentId}`)
            }
          />
        </div>
      )
    }
    return <LoadingState rows={4} />
  }

  const { student } = detail
  const bookNames = student.books.map((b) => bookName(idx, b.bookId))

  return (
    <div>
      <Link
        to={back}
        className="mb-2 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--brand)] hover:underline"
      >
        <Icon name="arrow-left" size={15} />
        学生
      </Link>

      {(overviewQ.error || progressQ.error) && (
        <Notice tone="warn" className="mb-3 flex items-center justify-between gap-2">
          <span>刷新失败（{overviewQ.error ?? progressQ.error}），以下为上次数据</span>
          <TButton onClick={() => invalidate(`progress:${student.id}`, `students:overview:${student.id}`)}>重试</TButton>
        </Notice>
      )}

      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 font-display text-[26px] font-bold leading-tight text-ink">
            {isSproutKind(overview?.sproutKind) && <img className="h-12 w-12 object-contain" alt="" src={sproutImageUrl(overview.sproutKind, overview.sproutStage ?? 0)} />}
            {student.displayName}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] text-[var(--ink-soft)] tabular-nums">
            <span>学号 {student.studentNumber}</span>
            {student.groupIds.map((gid) => {
              const name = groupMap.get(gid)
              if (!name) return null
              return (
                <Link key={gid} to={`${base}/groups/${gid}`} className="font-semibold text-[var(--brand)] hover:underline">
                  {name} →
                </Link>
              )
            })}
            {bookNames.length > 0 && <span>教材：{bookNames.join('、')}</span>}
          </div>
        </div>

        <Link className="y-btn y-btn-primary" to={`${base}/assign?students=${student.id}`}>
          <Icon name="plus" size={16} />
          布置个人任务
        </Link>
      </header>

      <StudentBody key={student.id}
        detail={detail}
        overview={overview}
        idx={idx}
        base={base}
        showMore={showMore}
        setShowMore={setShowMore}
      />
    </div>
  )
}

function StudentBody({
  detail,
  overview,
  idx,
  base,
  showMore,
  setShowMore,
}: {
  detail: StudentProgressDetail
  overview: NonNullable<ReturnType<typeof usePupilOverview>['data']>
  idx: ReturnType<typeof useContentIndex>['data']
  base: string
  showMore: boolean
  setShowMore: (v: boolean) => void
}) {
  const now = serverNow()
  const todayYmd = dateInTz(now)
  const [todayYear, todayMonth, todayDay] = todayYmd.split('-').map(Number)

  const totalSeconds = overview?.time?.reduce((sum, item) => sum + item.seconds, 0) ?? 0

  const wordSummary = overview.words
  const calendarDays = useMemo(() => overview?.calendar ?? [], [overview])
  const checkedDaysTotal = useMemo(
    () => calendarDays.filter((d) => d.completed.length > 0).length,
    [calendarDays],
  )
  const learnedDaysTotal = overview?.daysLearned ?? calendarDays.filter((d) => d.learned).length

  // Current month calendar grid
  const monthGrid = useMemo(() => {
    const prefix = `${todayYear}-${String(todayMonth).padStart(2, '0')}-`
    const byDay = new Map(calendarDays.map((c) => [c.day, c]))
    const daysInMonth = new Date(Date.UTC(todayYear, todayMonth, 0)).getUTCDate()
    const firstDow = new Date(Date.UTC(todayYear, todayMonth - 1, 1)).getUTCDay()
    const leadingBlanks = (firstDow + 6) % 7 // Monday = 0
    const cells: Array<{ dayNum: number; ymd: string; learned: boolean; checked: boolean; isToday: boolean; isFuture: boolean }> = []
    let checkedInMonth = 0
    let learnedInMonth = 0
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${prefix}${String(d).padStart(2, '0')}`
      const mark = byDay.get(ymd)
      const checked = (mark?.completed?.length ?? 0) > 0
      const learned = !!mark?.learned
      if (checked) checkedInMonth++
      if (learned) learnedInMonth++
      cells.push({
        dayNum: d,
        ymd,
        learned,
        checked,
        isToday: d === todayDay,
        isFuture: d > todayDay,
      })
    }
    return { leadingBlanks, cells, checkedInMonth, learnedInMonth }
  }, [calendarDays, todayYear, todayMonth, todayDay])

  const weakWords: WeakWordItem[] = (overview?.weakWords ?? []).map(w => ({
    key: w.wordId, word: w.text, meaning: zhLabel(w.zh), wrongCount: w.wrongCount,
  }))

  const tasks = overview?.tasks ?? []
  const denom = Math.max(wordSummary.total, 1)
  const masteredPct = Math.min(100, Math.round((wordSummary.mastered / denom) * 100))
  const consPct = Math.min(100 - masteredPct, Math.round((wordSummary.consolidating / denom) * 100))

  // Recordings (lazy-loaded only when teacher expands 教材与跟读录音)
  const [expanded, setExpanded] = useState(false)
  const readings = [...(overview.selfReadings ?? [])].sort((a, b) => b.day.localeCompare(a.day))
  const recordingsQ = useRecordings(showMore ? detail.student.id : undefined)
  const recordingsByUnit = useMemo(() => {
    const m = new Map<string, Recording[]>()
    for (const r of recordingsQ.data?.items ?? []) {
      m.set(r.unitId, [...(m.get(r.unitId) ?? []), r])
    }
    return m
  }, [recordingsQ.data])

  const packsQ = useRecordingPacks(showMore && recordingsByUnit.size ? detail.units.map(u => u.unitId).filter(id => recordingsByUnit.has(id)) : null)
  const bookIds = detail.books.map((b) => b.bookId)
  const currentBookId =
    detail.student.currentBookId && bookIds.includes(detail.student.currentBookId)
      ? detail.student.currentBookId
      : (bookIds[0] ?? null)

  return (
    <div className="flex flex-col gap-5">
      {/* Top 4 KPI strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="学习概况">
        <div className="y-card px-4 py-3.5">
          <div className="text-xs text-[var(--ink-soft)]">来学天数</div>
          <div className="mt-1 text-[24px] font-bold text-[var(--brand)] tabular-nums">{learnedDaysTotal} 天</div>
          <div className="text-xs text-[var(--ink-muted)] tabular-nums">打卡 {checkedDaysTotal} 天</div>
        </div>

        <div className="y-card px-4 py-3.5">
          <div className="text-xs text-[var(--ink-soft)]">累计学习</div>
          <div className="mt-1 text-[24px] font-bold text-ink tabular-nums">
            {totalSeconds > 0 ? fmtTotalSeconds(totalSeconds) : '—'}
          </div>
          <div className="text-xs text-[var(--ink-muted)] tabular-nums">本月学习 {monthGrid.learnedInMonth} 天</div>
        </div>

        <div className="y-card col-span-2 px-4 py-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-[var(--ink-soft)]">总体单词掌握</span>
            <span className="text-[15px] font-bold text-[var(--brand)] tabular-nums">
              {wordSummary.mastered} / {wordSummary.total} 词
            </span>
          </div>
          <div className="y-bar mt-2.5 h-2.5">
            <div style={{ width: `${masteredPct}%`, background: 'var(--leaf)' }} />
            <div style={{ width: `${consPct}%`, background: 'var(--sun)' }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--ink-soft)] tabular-nums">
            <span>
              已掌握 <b className="text-ink">{wordSummary.mastered}</b>
            </span>
            <span>
              巩固中 <b className="text-ink">{wordSummary.consolidating}</b>
            </span>
            <span>
              需加强 <b className="text-[var(--terra-ink)]">{wordSummary.tricky}</b>
            </span>
          </div>
        </div>
      </section>

      {/* Calendar + Words to strengthen */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="y-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15.5px] font-bold text-ink">打卡日历</h2>
            <span className="text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
              {todayYear}年{todayMonth}月 · 打卡 {monthGrid.checkedInMonth} 天
            </span>
          </div>
          <div className="t-cal-weekdays">
            <span>一</span>
            <span>二</span>
            <span>三</span>
            <span>四</span>
            <span>五</span>
            <span>六</span>
            <span>日</span>
          </div>
          <div className="t-cal-grid tabular-nums">
            {Array.from({ length: monthGrid.leadingBlanks }).map((_, i) => (
              <span key={`blank-${i}`} />
            ))}
            {monthGrid.cells.map((c) => {
              const cls = c.isFuture
                ? 'future'
                : c.checked
                  ? 'checked'
                  : c.learned
                    ? 'learned'
                    : ''
              return (
                <div
                  key={c.ymd}
                  title={`${c.ymd}${c.checked ? ' · 打卡完成' : c.learned ? ' · 已学习' : ''}`}
                  data-cal-state={c.checked ? 'checked' : c.learned ? 'learned' : 'empty'}
                  className={`t-cal-day ${cls} ${c.isToday ? 'today' : ''}`}
                >
                  {c.dayNum}
                </div>
              )
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-4 border-t border-dashed border-[var(--line)] pt-2.5 text-[11.5px] text-[var(--ink-soft)]">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[#e5f2dd]" />
              已学习
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--leaf)]" />
              打卡完成
            </span>
          </div>
        </div>

        <div className="y-card p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-[15.5px] font-bold text-ink">需加强单词</h2>
            {weakWords.length > 0 && (
              <span className="y-chip y-chip-warn tabular-nums">{weakWords.length} 词</span>
            )}
          </div>
          {weakWords.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--ink-muted)]">暂无需要加强的单词</p>
          ) : (
            <div className="rounded-[14px] border border-[#efc9bc] bg-[var(--terra-soft)] px-3 py-1.5">
              <table className="w-full border-collapse text-[13.5px]">
                <tbody>
                  {weakWords.map((w) => (
                    <tr key={w.key} className="border-b border-[#963f29]/12 last:border-0">
                      <td className="py-2 pr-2 font-word font-bold text-[var(--terra-ink)]">{w.word}</td>
                      <td className="py-2 px-1.5 text-xs text-[var(--ink-soft)]">{w.meaning}</td>
                      <td className="py-2 text-right text-xs font-bold text-[var(--terra-ink)] tabular-nums">
                        {w.wrongCount > 0 ? `错 ${w.wrongCount} 次` : '需复习'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {readings.length > 0 && <section aria-labelledby="pupil-self-heading">
        <h2 id="pupil-self-heading" className="mb-2.5 text-[15.5px] font-bold text-ink">自学</h2>
        <div className="y-card divide-y divide-[var(--line)] px-4">
          {(expanded ? readings : readings.slice(0, 5)).map(row => <div key={row.day + row.unitId} className="flex flex-wrap items-center gap-2 py-3 text-sm">
            <time dateTime={row.day} className="text-ink-soft">{Number(row.day.slice(5, 7))}月{Number(row.day.slice(8, 10))}日</time>
            <strong>{unitLabel(idx, row.unitId).title}</strong>
            <span>点读 {row.heard}/{row.total} 句</span>
            {!!row.aloud && <span>跟读 {row.aloud} 句</span>}
            {!!row.manual && <span>学生自己标记 {row.manual} 句</span>}
            {!!row.seconds && <span>{elapsed(row.seconds)}</span>}
          </div>)}
          {readings.length > 5 && <button type="button" aria-expanded={expanded}
            className="w-full py-3 text-sm font-semibold text-[var(--brand)]" onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起' : `展开全部 ${readings.length} 条`}
          </button>}
        </div>
      </section>}
      <section aria-labelledby="pupil-tasks-heading">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h2 id="pupil-tasks-heading" className="text-[15.5px] font-bold text-ink">
            任务
          </h2>
          {tasks.length > 0 && (
            <span className="text-xs text-[var(--ink-muted)] tabular-nums">共 {tasks.length} 项</span>
          )}
        </div>

        {tasks.length === 0 ? (
          <div className="y-card">
            <EmptyState
              icon="assign"
              title="还没有布置给该学生的任务"
              action={
                <Link to={`${base}/assign?students=${detail.student.id}`} className="y-btn y-btn-primary">
                  布置个人任务
                </Link>
              }
            />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {tasks.map((t) => (
              <TaskOverviewCard key={t.id} task={t} idx={idx} base={base} hideTarget pupilMode studentId={detail.student.id} />
            ))}
          </div>
        )}
      </section>

      {/* Secondary: Books & Recordings drawer/toggle so nothing is lost */}
      <div className="border-t border-[var(--line)] pt-3">
        <button
          type="button"
          onClick={() => setShowMore(!showMore)}
          className="text-xs font-semibold text-[var(--brand)] hover:underline"
        >
          {showMore ? '收起教材授权' : '教材授权'}
        </button>

        {showMore && (
          <div className="mt-4 flex flex-col gap-4">
            <BooksPanel
              student={detail.student}
              books={detail.books}
              tests={detail.bookTests}
              currentBookId={currentBookId}
            />
            {recordingsQ.error && <ErrorState message={recordingsQ.error} onRetry={() => invalidate('recordings:')} />}
            {packsQ.error && <ErrorState message={packsQ.error} onRetry={() => invalidate('packs:')} />}
            {packsQ.loading && <LoadingState rows={2} label="正在加载单元…" />}
            {packsQ.data?.map((p) => (
              <RecordingsPanel
                key={p.unit.id}
                studentId={detail.student.id}
                pack={p}
                items={recordingsByUnit.get(p.unit.id) ?? []}
                loading={!recordingsQ.data && !recordingsQ.error}
                error={recordingsQ.error}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function RecordingsPanel({
  studentId,
  pack,
  items,
  loading,
  error,
}: {
  studentId: string
  pack: Pack
  items: Recording[]
  loading: boolean
  error: string | null
}) {
  const [playing, setPlaying] = useState<string | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const bySentence = useMemo(() => {
    const m = new Map<string, Recording[]>()
    for (const r of items) m.set(r.sentenceId, [...(m.get(r.sentenceId) ?? []), r])
    return m
  }, [items])

  const onPlay = (r: Recording) => {
    const el = audioRef.current
    if (!el || !r.playUrl) return
    setPlayError(null)
    if (playing === r.id) {
      el.pause()
      setPlaying(null)
      return
    }
    if (r.playUrlExpiresAt && new Date(r.playUrlExpiresAt).getTime() < Date.now()) {
      invalidate(`recordings:${studentId}:all`)
      setPlayError('播放地址已过期，已刷新，请再点一次。')
      return
    }
    el.src = r.playUrl
    setPlaying(r.id)
    el.play().catch(() => {
      setPlaying(null)
      setPlayError('录音播放失败，请稍后再试。')
    })
  }

  return (
    <Panel title={`历史录音 · ${pack.unit.title}`}>
      <audio
        ref={audioRef}
        preload="none"
        onEnded={() => setPlaying(null)}
        onError={() => playing && (setPlaying(null), setPlayError('录音播放失败，请稍后再试。'))}
        hidden
      />
      {playError && <Notice tone="warn" className="mx-5 mt-4">{playError}</Notice>}
      {error && items.length === 0 ? (
        <LoadError message={error} />
      ) : loading ? (
        <LoadingState rows={2} />
      ) : items.length === 0 ? (
        <Empty>还没有跟读录音。</Empty>
      ) : (
        <div className="grid gap-4 p-5 lg:grid-cols-2">
          {pack.texts.map((t) => (
            <div key={t.id} className="rounded-2xl border border-[var(--line)]">
              <div className="border-b border-[var(--line)] px-4 py-2 font-display font-bold">
                {t.title}
              </div>
              <ul>
                {t.sentences.map((s) => {
                  const recs = bySentence.get(s.id) ?? []
                  return (
                    <li key={s.id} className="border-b border-ink/5 px-4 py-2.5 last:border-0">
                      <div className="font-word text-[15px]">{s.text}</div>
                      {recs.length === 0 ? (
                        <div className="mt-1 text-xs text-[var(--ink-muted)]">没有录音</div>
                      ) : (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {recs.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => onPlay(r)}
                              className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold ${
                                playing === r.id ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]' : 'border-[var(--line-strong)] bg-card'
                              }`}
                            >
                              <span aria-hidden>{playing === r.id ? '■' : '▶'}</span>
                              {r.activity === 'T3_readalong' ? '跟读' : '角色扮演'}
                              <span className="text-[var(--ink-soft)]">
                                {fmtSeconds(r.durationMs)} · {fmtDateTime(r.clientTs)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
