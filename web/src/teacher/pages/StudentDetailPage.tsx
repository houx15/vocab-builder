import { useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState } from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import type { Pack } from '../../lib/content'
import {
  bookName,
  invalidate,
  useAllPacks,
  useContentIndex,
  useGroups,
  usePupilOverview,
  useRecordings,
  useStudentProgress,
  useTeacherBase,
} from '../data'
import { fmtDateTime, fmtDuration, fmtSeconds, zhLabel } from '../format'
import { dateInTz } from '../taskFormat'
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
  const packsQ = useAllPacks()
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

  if (!detail && !overview) {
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

  if (!detail) {
    if (progressQ.error) {
      return (
        <div>
          <Link to={back} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline">
            <Icon name="arrow-left" size={15} />
            学生
          </Link>
          <ErrorState
            message={progressQ.errorStatus === 404 ? '找不到这个学生（可能已被删除）。' : progressQ.error}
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
          <h1 className="font-display text-[26px] font-bold leading-tight text-ink">{student.displayName}</h1>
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

      <StudentBody
        detail={detail}
        overview={overview}
        packs={packsQ.data ?? []}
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
  packs,
  idx,
  base,
  showMore,
  setShowMore,
}: {
  detail: StudentProgressDetail
  overview: ReturnType<typeof usePupilOverview>['data']
  packs: Pack[]
  idx: ReturnType<typeof useContentIndex>['data']
  base: string
  showMore: boolean
  setShowMore: (v: boolean) => void
}) {
  const [now] = useState(() => new Date())
  const todayYmd = dateInTz(now)
  const [todayYear, todayMonth, todayDay] = todayYmd.split('-').map(Number)

  const totalSeconds = useMemo(() => {
    if (overview?.time && overview.time.length > 0) {
      return overview.time.reduce((sum, t) => sum + (t.seconds ?? 0), 0)
    }
    return Math.round(detail.totalTimeSpentMs / 1000)
  }, [overview, detail.totalTimeSpentMs])

  const wordSummary = useMemo(() => {
    if (overview?.words) {
      return overview.words
    }
    const total = detail.books.reduce((n, b) => n + b.wordCounts.total, 0)
    const mastered = detail.books.reduce((n, b) => n + b.wordCounts.mastered + b.wordCounts.graduated, 0)
    const consolidating = detail.books.reduce((n, b) => n + b.wordCounts.learning, 0)
    const tricky = detail.books.reduce((n, b) => n + b.wordCounts.dormant, 0)
    return { total, mastered, consolidating, tricky }
  }, [overview, detail.books])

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

  // Derive words to strengthen from student's real wordStates + recentAttempts
  const weakWords = useMemo<WeakWordItem[]>(() => {
    const wordMap = new Map(packs.flatMap((p) => p.words.map((w) => [w.id, w] as const)))
    const wrongByWord = new Map<string, number>()
    for (const a of detail.recentAttempts) {
      if (!a.correct && a.wordId) {
        wrongByWord.set(a.wordId, (wrongByWord.get(a.wordId) ?? 0) + 1)
      }
    }
    const items: WeakWordItem[] = []
    const seen = new Set<string>()
    for (const ws of detail.wordStates) {
      const errs = wrongByWord.get(ws.wordId) ?? 0
      if (ws.status === 'dormant' || ws.needsRelearn || errs > 0) {
        const meta = wordMap.get(ws.wordId)
        if (!meta) continue
        seen.add(ws.wordId)
        items.push({
          key: ws.wordId,
          word: meta.text,
          meaning: zhLabel(meta.zh),
          wrongCount: errs,
        })
      }
    }
    for (const [wid, errs] of wrongByWord) {
      if (seen.has(wid)) continue
      const meta = wordMap.get(wid)
      if (!meta) continue
      items.push({ key: wid, word: meta.text, meaning: zhLabel(meta.zh), wrongCount: errs })
    }
    return items.sort((a, b) => b.wrongCount - a.wrongCount || a.word.localeCompare(b.word)).slice(0, 10)
  }, [detail.wordStates, detail.recentAttempts, packs])

  const tasks = overview?.tasks ?? []
  const denom = Math.max(wordSummary.total, 1)
  const masteredPct = Math.min(100, Math.round((wordSummary.mastered / denom) * 100))
  const consPct = Math.min(100 - masteredPct, Math.round((wordSummary.consolidating / denom) * 100))

  // Recordings (lazy-loaded only when teacher expands 教材与跟读录音)
  const recordingsQ = useRecordings(showMore ? detail.student.id : undefined)
  const recordingsByUnit = useMemo(() => {
    const m = new Map<string, Recording[]>()
    for (const r of recordingsQ.data?.items ?? []) {
      m.set(r.unitId, [...(m.get(r.unitId) ?? []), r])
    }
    return m
  }, [recordingsQ.data])

  const grantedUnits = useMemo(() => new Set(detail.units.map((u) => u.unitId)), [detail.units])
  const bookPacks = useMemo(() => packs.filter((p) => grantedUnits.has(p.unit.id)), [packs, grantedUnits])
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
            {totalSeconds > 0 ? fmtTotalSeconds(totalSeconds) : fmtDuration(detail.totalTimeSpentMs)}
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

      {/* Tasks — heading is simply `任务` (picture-notes.md #5) */}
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
              <TaskOverviewCard key={t.id} task={t} idx={idx} base={base} hideTarget pupilMode />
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
          {showMore ? '收起教材与跟读录音' : '查看教材授权与跟读录音 →'}
        </button>

        {showMore && (
          <div className="mt-4 flex flex-col gap-4">
            <BooksPanel
              student={detail.student}
              books={detail.books}
              tests={detail.bookTests}
              currentBookId={currentBookId}
            />
            {bookPacks.map((p) => (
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
    <Panel title={`跟读录音 · ${pack.unit.title}`}>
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
