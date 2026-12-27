import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { api, call, type Schemas } from '../lib/api'
import { useChinaToday } from '../lib/chinaDay'
import { onOutboxDelivered } from '../lib/outbox'
import { useSession } from '../lib/session'
import { effectiveMood, isSproutKind, lessonPoseUrl, sproutImageUrl, stageFromLeaves } from '../lib/sprout'

type StudyLog = Schemas['StudyLog']
type StudyDay = Schemas['StudyDay']
type StudyEvent = Schemas['StudyEvent']

interface ScopedStudyLog {
  studentId: string
  month: string
  data: StudyLog
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function monthMeta(ym: string) {
  const [year, month] = ym.split('-').map(Number)
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay() // 0=Sun..6=Sat
  const leadingBlanks = (firstDow + 6) % 7 // Monday-first
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { year, month, leadingBlanks, totalDays }
}

function formatDayHeading(ymd: string, todayYmd: string): string {
  const [, m, d] = ymd.split('-').map(Number)
  if (ymd === todayYmd) return `今天 · ${m}月${d}日`
  const [ty, tm, td] = todayYmd.split('-').map(Number)
  const yest = new Date(Date.UTC(ty, tm - 1, td - 1))
  const yestYmd = `${yest.getUTCFullYear()}-${String(yest.getUTCMonth() + 1).padStart(2, '0')}-${String(yest.getUTCDate()).padStart(2, '0')}`
  if (ymd === yestYmd) return `昨天 · ${m}月${d}日`
  return `${m}月${d}日`
}

export function StudyRecordTab({ index }: { index: ContentIndex | null }) {
  const studentId = useSession((s) => s.student?.id)
  const garden = useSession((s) => s.garden)
  const todayYmd = useChinaToday()
  const maxMonth = todayYmd.slice(0, 7)

  const [month, setMonth] = useState(maxMonth)
  const prevMaxMonth = useRef(maxMonth)
  useEffect(() => {
    if (prevMaxMonth.current !== maxMonth) {
      if (month === prevMaxMonth.current) setMonth(maxMonth)
      prevMaxMonth.current = maxMonth
    }
  }, [maxMonth, month])
  const [dir, setDir] = useState(0)
  const [scopedLog, setScopedLog] = useState<ScopedStudyLog | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const reqSeqRef = useRef(0)

  // Refetch automatically whenever outbox delivers late answers for THIS pupil.
  useEffect(() => {
    if (!studentId) return
    return onOutboxDelivered((sid) => {
      if (sid === studentId) setReloadTick((n) => n + 1)
    })
  }, [studentId])

  useEffect(() => {
    if (!studentId) {
      setScopedLog(null)
      setLoading(false)
      setError(false)
      return
    }
    const seq = ++reqSeqRef.current
    const forStudent = studentId
    const forMonth = month
    setLoading(true)
    setError(false)
    setSelectedDate(null)
    // Drop any response belonging to another pupil or another month immediately.
    setScopedLog((cur) => (cur && cur.studentId === forStudent && cur.month === forMonth ? cur : null))

    void call(api.GET('/me/study-log', { params: { query: { month: forMonth, includePartial: true } } }))
      .then((res) => {
        if (seq !== reqSeqRef.current) return
        setScopedLog({ studentId: forStudent, month: forMonth, data: res })
        setError(false)
      })
      .catch(() => {
        if (seq !== reqSeqRef.current) return
        setScopedLog((cur) => (cur && cur.studentId === forStudent && cur.month === forMonth ? cur : null))
        setError(true)
      })
      .finally(() => {
        if (seq === reqSeqRef.current) setLoading(false)
      })
  }, [studentId, month, reloadTick])

  // Only data that truly matches THIS pupil and THIS month may render.
  const log = scopedLog && scopedLog.studentId === studentId && scopedLog.month === month ? scopedLog.data : null

  const unitTitleOf = (unitId?: string) => {
    if (!unitId) return ''
    return index?.units.find((u) => u.unit.id === unitId)?.unit.title ?? unitId
  }

  const bookNameOf = (bookId?: string) => {
    if (!bookId) return ''
    return index?.units.find((u) => u.book.id === bookId)?.book.name ?? bookId
  }

  const dayMap = useMemo(() => {
    const m = new Map<string, StudyDay>()
    for (const d of log?.days ?? []) m.set(d.date, d)
    return m
  }, [log])

  const groupedDays = useMemo(() => {
    const byDate = new Map<string, StudyEvent[]>()
    for (const ev of log?.events ?? []) {
      const list = byDate.get(ev.date) ?? []
      list.push(ev)
      byDate.set(ev.date, list)
    }
    const dates = [...new Set([...byDate.keys(), ...(log?.days ?? []).map((d) => d.date)])].sort((a, b) =>
      b.localeCompare(a),
    )
    const filtered = selectedDate ? dates.filter((d) => d === selectedDate) : dates
    return filtered.map((date) => ({
      date,
      day: dayMap.get(date),
      events: byDate.get(date) ?? [],
    }))
  }, [log, dayMap, selectedDate])

  const meta = monthMeta(month)
  const weeks = useMemo(() => {
    const cells: (number | null)[] = [
      ...Array.from({ length: meta.leadingBlanks }, () => null),
      ...Array.from({ length: meta.totalDays }, (_, i) => i + 1),
    ]
    while (cells.length % 7 !== 0) cells.push(null)
    const rows: (number | null)[][] = []
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7))
    return rows
  }, [meta.leadingBlanks, meta.totalDays])

  const kind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'
  const stage = stageFromLeaves(garden?.leaves ?? 0)
  const mood = garden ? effectiveMood(garden) : 'well'
  const canNext = month < maxMonth

  const turnMonth = (delta: number) => {
    const next = shiftMonth(month, delta)
    if (next > maxMonth) return
    setDir(delta)
    setMonth(next)
  }

  const hasMonthActivity = Boolean(!error && log && log.days.length > 0)

  return (
    <div className="growth-record-grid" data-testid="study-record-tab">
      {/* Left / Top: Leaf Calendar one loves to fill */}
      <section className="growth-cal-card" aria-label="学习月历">
        {hasMonthActivity && (
          <div className="growth-cal-banner">
            <img
              src={sproutImageUrl(kind, stage, mood)}
              alt=""
              width={52}
              height={52}
              className="h-[52px] w-[52px] shrink-0 object-contain"
              draggable={false}
            />
            <div className="min-w-0">
              <div className="text-[15px] font-bold text-[var(--brand)] tabular-nums">
                {meta.month} 月点亮 <span className="font-display text-[18px]">{log?.days.length ?? 0}</span> 天
              </div>
              <div className="mt-0.5 text-xs text-[#486653] tabular-nums">
                {garden && garden.streak > 0 ? `连续 ${garden.streak} 天 · ` : ''}
                累计 {log?.totalDays ?? garden?.days ?? 0} 天
              </div>
            </div>
          </div>
        )}

        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-[14.5px] font-bold text-ink tabular-nums">
            {meta.year} 年 {meta.month} 月
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => turnMonth(-1)}
              aria-label="上个月"
              className="growth-cal-nav-btn"
            >
              <Icon name="arrow-left" size={14} />
            </button>
            <button
              type="button"
              onClick={() => turnMonth(1)}
              disabled={!canNext}
              aria-label="下个月"
              className="growth-cal-nav-btn"
            >
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
        </div>

        <div className="growth-cal-weekdays" aria-hidden="true">
          <span>一</span>
          <span>二</span>
          <span>三</span>
          <span>四</span>
          <span>五</span>
          <span>六</span>
          <span>日</span>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={month}
            initial={{ opacity: 0, x: dir * 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -dir * 16 }}
            transition={{ duration: 0.16 }}
            className="growth-cal-days"
            role="grid"
            aria-label={`${meta.year}年${meta.month}月`}
          >
            {weeks.map((week, wi) => (
              <div key={`w-${wi}`} role="row" className="contents">
                {week.map((d, di) => {
                  if (d === null) {
                    return <span key={`blank-${wi}-${di}`} role="gridcell" aria-hidden="true" />
                  }
                  const ymd = `${month}-${String(d).padStart(2, '0')}`
                  const info = dayMap.get(ymd)
                  const isToday = ymd === todayYmd
                  const isFuture = ymd > todayYmd
                  const isSelected = selectedDate === ymd
                  const clickable = Boolean(info)

                  return (
                    <div key={ymd} role="gridcell" className="contents">
                      <button
                        type="button"
                        disabled={!clickable}
                        data-cal-date={ymd}
                        data-cal-level={info?.level ?? 'empty'}
                        aria-pressed={isSelected}
                        aria-label={`${meta.month}月${d}日${info ? `，学习日，获得${info.leavesEarned}片叶子` : ''}`}
                        onClick={() => setSelectedDate((cur) => (cur === ymd ? null : ymd))}
                        className={`growth-cal-day ${info ? info.level : ''} ${isToday ? 'today' : ''} ${isFuture ? 'future' : ''} ${isSelected ? 'selected' : ''}`}
                      >
                        <span className="tabular-nums">{d}</span>
                        {info && <span className="growth-cal-dot" aria-hidden="true" />}
                      </button>
                    </div>
                  )
                })}
              </div>
            ))}
          </motion.div>
        </AnimatePresence>

        <div className="growth-cal-legend">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[#e7f3df]" />
              学习日
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[#5d9b54]" />
              测验/听写
            </span>
          </div>
          {selectedDate && (
            <button
              type="button"
              onClick={() => setSelectedDate(null)}
              className="font-bold text-[var(--brand)] hover:underline"
            >
              看整月
            </button>
          )}
        </div>
      </section>

      {/* Right / Bottom: Day-by-day real study log */}
      <section aria-label="每日学习记录" className="min-w-0">
        {error ? (
          <div role="alert" className="growth-empty-card">
            <p className="text-sm font-semibold text-[var(--terra-ink)]">学习记录暂时没加载出来</p>
            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              className="pupil-note-btn secondary mt-3"
            >
              再试一次
            </button>
          </div>
        ) : loading && !log ? (
          <p role="status" className="py-6 text-sm text-[var(--ink-soft)]">
            正在打开学习记录…
          </p>
        ) : groupedDays.length === 0 ? (
          <div className="growth-empty-card" data-testid="study-record-empty">
            <img
              src={lessonPoseUrl(kind, 'glad')}
              alt=""
              width={72}
              height={72}
              className="mx-auto mb-2 h-[72px] w-[72px] object-contain"
              draggable={false}
            />
            <div className="text-[15px] font-bold text-ink">{meta.month} 月还没有学习记录</div>
            {month === maxMonth ? (
              <Link to="/books" className="pupil-note-btn primary mt-3">
                去自学
              </Link>
            ) : (
              <button type="button" onClick={() => setMonth(maxMonth)} className="pupil-note-btn secondary mt-3">
                回到本月
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {groupedDays.map(({ date, day, events }) => (
              <div key={date} data-log-day={date}>
                <div className="mb-2 flex items-center justify-between px-1">
                  <div className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink">
                    <Icon name="leaf" size={14} className="text-[var(--meadow-green)]" />
                    <span>{formatDayHeading(date, todayYmd)}</span>
                  </div>
                  {day && day.leavesEarned > 0 && (
                    <span className="rounded-full bg-[#e8f3e3] px-2.5 py-0.5 text-xs font-bold text-[#2f6c2a] tabular-nums">
                      +{day.leavesEarned} 片叶子
                    </span>
                  )}
                </div>

                {events.length > 0 && (
                  <div className="growth-ev-list">
                    {events.map((ev, idx) => (
                      <StudyEventRow
                        key={`${date}-${ev.type}-${ev.unitId ?? ev.dictationId ?? ev.testId ?? idx}`}
                        ev={ev}
                        unitTitle={unitTitleOf(ev.unitId)}
                        bookName={bookNameOf(ev.bookId)}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function StudyEventRow({
  ev,
  unitTitle,
  bookName,
}: {
  ev: StudyEvent
  unitTitle: string
  bookName: string
}) {
  if (ev.type === 'read') {
    return (
      <div className="growth-ev-row">
        <span className="growth-ev-ico read">
          <Icon name="mod-read" size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold text-ink">点读 · {unitTitle || '课本点读'}</div>
        </div>
        <span className="rounded-full bg-[#e8f3e3] px-2.5 py-0.5 text-xs font-bold text-[#2f6c2a]">{ev.status === 'in_progress' ? '进行中' : '完成'}</span>
      </div>
    )
  }

  if (ev.type === 'learn') {
    const hasQuiz = typeof ev.quizTotal === 'number' && ev.quizTotal > 0 && typeof ev.quizCorrect === 'number'
    const pct = hasQuiz ? Math.round((ev.quizCorrect! * 100) / ev.quizTotal!) : null
    return (
      <div className="growth-ev-row">
        <span className="growth-ev-ico learn">
          <Icon name="mod-learn" size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold text-ink">单词 · {unitTitle}</div>
          {typeof ev.wordsLearned === 'number' && ev.wordsLearned > 0 && (
            <div className="mt-0.5 text-xs text-[var(--ink-soft)] tabular-nums">练过 {ev.wordsLearned} 词</div>
          )}
        </div>
        {pct != null && (
          <span className="font-display text-[15px] font-bold text-[var(--brand)] tabular-nums">测验 {pct}%</span>
        )}
      </div>
    )
  }

  if (ev.type === 'review') {
    const total = ev.totalCount ?? 0
    const correct = ev.correctCount ?? 0
    return (
      <div className="growth-ev-row">
        <span className="growth-ev-ico review">
          <Icon name="water" size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold text-ink">复习</div>
        </div>
        {total > 0 && (
          <span className="font-display text-[14.5px] font-bold text-[var(--brand)] tabular-nums">
            答对 {correct}/{total}
          </span>
        )}
      </div>
    )
  }

  if (ev.type === 'dictation') {
    const published = ev.status === 'published'
    const total = ev.totalCount ?? 0
    const correct = ev.correctCount ?? 0
    const wrong = ev.wrongWords ?? []
    return (
      <div className="growth-ev-row">
        <span className="growth-ev-ico dict">
          <Icon name="mod-dictate" size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold text-ink">听写 · {unitTitle || '听写卷'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-soft)] tabular-nums">
            {published && total > 0 ? (
              <span>
                拼写对 {correct}/{total}
              </span>
            ) : (
              <span>已交卷</span>
            )}
            {published && wrong.length > 0 && (
              <span className="font-semibold text-[var(--terra-ink)]">
                拼错：<span className="font-word">{wrong.slice(0, 3).join(', ')}{wrong.length > 3 ? '…' : ''}</span>
              </span>
            )}
          </div>
        </div>
        {ev.dictationId && (
          <Link
            to={`/dictation/${ev.dictationId}?return=%2Fgrowth`}
            state={{ from: '/growth' }}
            className="growth-ev-link"
          >
            看卷面
          </Link>
        )}
      </div>
    )
  }

  // book_test
  const total = ev.totalCount ?? 0
  const correct = ev.correctCount ?? 0
  const pct = total > 0 ? Math.round((correct * 100) / total) : null
  return (
    <div className="growth-ev-row">
      <span className="growth-ev-ico grad">
        <Icon name="grad" size={17} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-bold text-ink">《{bookName || ev.bookId}》毕业测试</div>
      </div>
      <div className="flex items-center gap-2">
        {pct != null && <span className="font-display text-[15px] font-bold text-[var(--brand)] tabular-nums">{pct}%</span>}
        {ev.testId && (
          <Link to={`/test/${ev.testId}`} state={{ from: '/growth' }} className="growth-ev-link">
            看成绩
          </Link>
        )}
      </div>
    </div>
  )
}
