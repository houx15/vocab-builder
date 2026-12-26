import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { JoinedWord } from '../components/Block'
import { BookPicker } from '../components/BookPicker'
import { Icon } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { api, call, type Schemas } from '../lib/api'
import { play, stopAudio } from '../lib/audio'
import { assetUrl, loadPack, wordById, type Pack, type Word } from '../lib/content'
import { onOutboxDelivered } from '../lib/outbox'
import { uuid } from '../lib/rng'
import { useSession } from '../lib/session'
import { isSproutKind, lessonPoseUrl } from '../lib/sprout'
import { chinaTodayYmd, useChinaToday } from '../lib/chinaDay'
import { saveBankPracticeQueue, loadBankPracticeQueue, complete } from './bankPractice'

type WordBank = Schemas['WordBank']
type BankWord = Schemas['BankWord']
type WordHistory = Schemas['WordHistory']
type FilterStatus = 'all' | 'tricky' | 'consolidating' | 'mastered'

interface ScopedBank {
  studentId: string
  data: WordBank
}

interface ScopedHistory {
  studentId: string
  wordId: string
  data: WordHistory
}

const FOCUSABLE_SEL =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const STATUS_RANK: Record<BankWord['status'], number> = {
  tricky: 0,
  consolidating: 1,
  mastered: 2,
}

const EVENT_LABELS: Record<WordHistory['events'][number]['kind'], string> = {
  learn: '单词学习',
  quiz: '单元测验',
  review: '复习',
  dictation: '听写',
  practice: '单词练习',
  book_test: '毕业测试',
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(d)
  const m = parts.find((p) => p.type === 'month')?.value
  const day = parts.find((p) => p.type === 'day')?.value
  return m && day ? `${m}月${day}日` : ''
}

export function WordBankTab({
  index,
  onSummaryChange,
}: {
  index: ContentIndex | null
  onSummaryChange?: (total: number) => void
}) {
  const navigate = useNavigate()
  const today = useChinaToday()
  const studentId = useSession((s) => s.student?.id)
  const resume = useMemo(() => loadBankPracticeQueue(studentId), [studentId])
  const garden = useSession((s) => s.garden)
  const home = useSession((s) => s.home)
  const kind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'

  const [scopedBank, setScopedBank] = useState<ScopedBank | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [historyReloadTick, setHistoryReloadTick] = useState(0)

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all')
  const [bookFilter, setBookFilter] = useState<string>('all')
  const [unitFilter, setUnitFilter] = useState<string>('all')
  const [showRule, setShowRule] = useState(false)
  const [clearedNotice, setClearedNotice] = useState<number>(0)

  const [selectedWord, setSelectedWord] = useState<BankWord | null>(null)
  const [scopedHistory, setScopedHistory] = useState<ScopedHistory | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(false)
  const [packWord, setPackWord] = useState<{ wordId: string; word: Word; pack: Pack } | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)

  const bankReqSeqRef = useRef(0)
  const historyReqSeqRef = useRef(0)
  const onSummaryChangeRef = useRef(onSummaryChange)
  onSummaryChangeRef.current = onSummaryChange
  const drawerRef = useRef<HTMLElement | null>(null)
  const returnFocusWordIdRef = useRef<string | null>(null)
  const [isOverlayDrawer, setIsOverlayDrawer] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 1023px)')
    const sync = () => setIsOverlayDrawer(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  // Reset pupil-scoped drawer/filters immediately when another pupil signs in.
  const prevStudentRef = useRef<string | undefined>(studentId)
  useEffect(() => {
    if (prevStudentRef.current === studentId) return
    prevStudentRef.current = studentId
    setScopedBank(null)
    setSelectedWord(null)
    setScopedHistory(null)
    setPackWord(null)
    setClearedNotice(0)
    setQuery('')
    setStatusFilter('all')
    setBookFilter('all')
    setUnitFilter('all')
  }, [studentId])

  // Automatically refetch when outbox delivers late answers for THIS pupil!
  useEffect(() => {
    if (!studentId) return
    return onOutboxDelivered((sid) => {
      if (sid === studentId) {
        setReloadTick((n) => n + 1)
        setHistoryReloadTick((n) => n + 1)
      }
    })
  }, [studentId])

  useEffect(() => {
    if (!studentId) {
      setScopedBank(null)
      setLoading(false)
      setError(false)
      return
    }
    const seq = ++bankReqSeqRef.current
    const forStudent = studentId
    setLoading(true)
    setError(false)
    void call(api.GET('/me/word-bank'))
      .then((res) => {
        if (seq !== bankReqSeqRef.current) return
        setScopedBank({ studentId: forStudent, data: res })
        setSelectedWord((cur) => (cur ? res.items.find((x) => x.wordId === cur.wordId) ?? null : null))
        onSummaryChangeRef.current?.(res.summary.total)
        const prevKey = `vb.bank.tricky.${forStudent}`
        try {
          const prevRaw = sessionStorage.getItem(prevKey)
          const prev = prevRaw !== null ? Number(prevRaw) : null
          if (prev !== null && Number.isFinite(prev) && res.summary.tricky < prev) {
            setClearedNotice(prev - res.summary.tricky)
          }
          sessionStorage.setItem(prevKey, String(res.summary.tricky))
        } catch {
          /* ignore */
        }
      })
      .catch(() => {
        if (seq !== bankReqSeqRef.current) return
        setError(true)
      })
      .finally(() => {
        if (seq === bankReqSeqRef.current) setLoading(false)
      })
    return () => {
      stopAudio()
    }
  }, [studentId, reloadTick])

  // On-demand word history + pack detail strictly keyed to (studentId, selectedWord.wordId)
  useEffect(() => {
    if (!selectedWord || !studentId) {
      setScopedHistory(null)
      setPackWord(null)
      setHistoryLoading(false)
      setHistoryError(false)
      return
    }
    const seq = ++historyReqSeqRef.current
    const forStudent = studentId
    const forWordId = selectedWord.wordId
    setHistoryLoading(true)
    setHistoryError(false)
    setScopedHistory((cur) => (cur && cur.studentId === forStudent && cur.wordId === forWordId ? cur : null))
    setPackWord((cur) => (cur && cur.wordId === forWordId ? cur : null))

    void call(api.GET('/me/word-bank/{wordId}/history', { params: { path: { wordId: forWordId } } }))
      .then((res) => {
        if (seq !== historyReqSeqRef.current) return
        setScopedHistory({ studentId: forStudent, wordId: forWordId, data: res })
        setHistoryError(false)
      })
      .catch(() => {
        if (seq !== historyReqSeqRef.current) return
        setHistoryError(true)
      })
      .finally(() => {
        if (seq === historyReqSeqRef.current) setHistoryLoading(false)
      })

    void loadPack(selectedWord.unitId)
      .then((pack) => {
        if (seq !== historyReqSeqRef.current) return
        const w = wordById(pack, forWordId)
        if (w) setPackWord({ wordId: forWordId, word: w, pack })
      })
      .catch(() => undefined)
  }, [selectedWord?.wordId, selectedWord?.unitId, studentId, historyReloadTick])

  const openWordDrawer = useCallback((w: BankWord) => {
    returnFocusWordIdRef.current = w.wordId
    setSelectedWord(w)
  }, [])

  const closeWordDrawer = useCallback(() => {
    const targetId = returnFocusWordIdRef.current ?? selectedWord?.wordId ?? null
    setSelectedWord(null)
    if (targetId) {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(targetId)
          : targetId.replace(/["\\]/g, '\\$&')
      window.requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-bank-word="${escaped}"]`)
        el?.focus()
      })
    }
  }, [selectedWord?.wordId])

  // Move focus into the drawer on open, handle Escape anywhere, and trap Tab when overlay veil is active.
  useEffect(() => {
    if (!selectedWord) return
    const raf = window.requestAnimationFrame(() => {
      drawerRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeWordDrawer()
        return
      }
      if (e.key === 'Tab' && isOverlayDrawer && drawerRef.current) {
        const focusables = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SEL)).filter(
          (el) => !el.hidden && !el.closest('[hidden]') && getComputedStyle(el).display !== 'none',
        )
        if (focusables.length === 0) {
          e.preventDefault()
          drawerRef.current.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement as HTMLElement | null
        if (e.shiftKey) {
          if (!active || active === drawerRef.current || active === first || !drawerRef.current.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (!active || active === last || !drawerRef.current.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [selectedWord?.wordId, isOverlayDrawer, closeWordDrawer])

  const bank = scopedBank && scopedBank.studentId === studentId ? scopedBank.data : null
  const history =
    scopedHistory &&
    selectedWord &&
    scopedHistory.studentId === studentId &&
    scopedHistory.wordId === selectedWord.wordId
      ? scopedHistory.data
      : null
  const currentPackWord = packWord && selectedWord && packWord.wordId === selectedWord.wordId ? packWord : null

  const bookNameMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const u of index?.units ?? []) m.set(u.book.id, u.book.name)
    return m
  }, [index])

  const unitTitleMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const u of index?.units ?? []) m.set(u.unit.id, u.unit.title)
    return m
  }, [index])

  const availableBooks = useMemo(() => {
    const ids = [...new Set((bank?.items ?? []).map((w) => w.bookId))]
    return ids.map((id) => ({ id, name: bookNameMap.get(id) ?? id }))
  }, [bank, bookNameMap])

  const availableUnits = useMemo(() => {
    if (bookFilter === 'all') return []
    const ids = [...new Set((bank?.items ?? []).filter((w) => w.bookId === bookFilter).map((w) => w.unitId))]
    return ids.map((id) => ({ id, title: unitTitleMap.get(id) ?? id }))
  }, [bank, bookFilter, unitTitleMap])

  const sortedItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = (bank?.items ?? []).filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false
      if (bookFilter !== 'all' && w.bookId !== bookFilter) return false
      if (unitFilter !== 'all' && w.unitId !== unitFilter) return false
      if (q && !w.text.toLowerCase().includes(q) && !w.zh.toLowerCase().includes(q)) return false
      return true
    })
    return [...list].sort((a, b) => {
      if (STATUS_RANK[a.status] !== STATUS_RANK[b.status]) {
        return STATUS_RANK[a.status] - STATUS_RANK[b.status]
      }
      if (a.status === 'tricky' && b.wrongCount !== a.wrongCount) {
        return b.wrongCount - a.wrongCount
      }
      return b.firstLearnedAt.localeCompare(a.firstLearnedAt)
    })
  }, [bank, query, statusFilter, bookFilter, unitFilter])

  const trickyWords = useMemo(
    () => (bank?.items ?? []).filter((w) => w.status === 'tricky').sort((a, b) => b.wrongCount - a.wrongCount),
    [bank],
  )

  const playWordAudio = async (w: BankWord) => {
    setPlayingId(w.wordId)
    try {
      const pack = await loadPack(w.unitId)
      const pw = wordById(pack, w.wordId)
      if (pw?.audio) await play(assetUrl(pw.audio))
    } catch {
      /* ignore audio playback failures */
    } finally {
      setPlayingId((cur) => (cur === w.wordId ? null : cur))
    }
  }

  const startPractice = (words: BankWord[], title: string, repeat: number) => {
    if (!words.length || !studentId) return
    const batch = words.slice(0, 6).map((w) => ({ unitId: w.unitId, wordId: w.wordId }))
    const sessionId = uuid()
    saveBankPracticeQueue({
      studentId,
      sessionId,
      words: batch,
      title,
      repeat,
    })
    navigate('/review?practice=bank&return=%2Fgrowth%3Ftab%3Dbank', {
      state: { from: '/growth?tab=bank', studentId, sessionId },
    })
  }

  const continuePractice = resume && !complete(resume) && (
    <button className="bank-terra-btn mb-3" onClick={() => navigate('/review?practice=bank&return=%2Fgrowth%3Ftab%3Dbank', {
      state: { from: '/growth?tab=bank', studentId, sessionId: resume.sessionId },
    })}>继续上次练习</button>
  )

  if (error) {
    return (
      <div role="alert" className="growth-empty-card">
        {continuePractice}
        <p className="text-sm font-semibold text-[var(--terra-ink)]">单词银行暂时没加载出来</p>
        <button type="button" onClick={() => setReloadTick((n) => n + 1)} className="pupil-note-btn secondary mt-3">
          再试一次
        </button>
      </div>
    )
  }

  if (loading && !bank) {
    return (
      <p role="status" className="py-6 text-sm text-[var(--ink-soft)]">
        正在打开单词银行…
      </p>
    )
  }

  if (!bank || bank.summary.total === 0) {
    return (
      <div className="growth-empty-card" data-testid="word-bank-empty">
        {continuePractice}
        <img
          src={lessonPoseUrl(kind, 'glad')}
          alt=""
          width={76}
          height={76}
          className="mx-auto mb-2 h-[76px] w-[76px] object-contain"
          draggable={false}
        />
        <div className="text-[15px] font-bold text-ink">还没有存下单词</div>
        <Link to="/books" className="pupil-note-btn primary mt-3">
          去自学
        </Link>
      </div>
    )
  }

  const { summary } = bank

  return (
    <div className={`bank-layout ${selectedWord ? 'has-drawer' : ''}`} data-testid="word-bank-tab">
      <div className="min-w-0">
        {continuePractice}
        {/* Growing Savings Banner — zero coloured left-edge bars, no duplicate status breakdown */}
        <section className="bank-savings-banner">
          <div className="flex items-center gap-3">
            <img src="/art/sprouts/leaf-sprout2.webp" alt="" width={40} height={40} className="h-10 w-10 shrink-0 object-contain" draggable={false} />
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-[28px] font-bold leading-none text-[var(--brand)] tabular-nums" data-testid="bank-total">
                {summary.total}
              </span>
              <span className="text-[14px] font-bold text-[var(--brand)]">个词存进银行</span>
            </div>
          </div>

          {summary.tricky > 0 && (
            <div className="bank-weak-callout">
              <span className="text-[13.5px] font-bold text-[var(--terra-ink)] tabular-nums">
                {summary.tricky} 个错词
              </span>
              <button
                type="button"
                onClick={() => startPractice(trickyWords, '错词练习', 2)}
                className="bank-terra-btn"
                data-testid="practice-tricky-btn"
              >
                <Icon name="bolt" size={14} />
                练错词
              </button>
            </div>
          )}
        </section>

        <AnimatePresence>
          {clearedNotice > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              role="status"
              className="mb-3 flex items-center justify-between rounded-2xl bg-[#e7f2e2] px-4 py-2.5 text-sm font-bold text-[var(--brand)]"
            >
              <span>移出了 {clearedNotice} 个错词</span>
              <button type="button" onClick={() => setClearedNotice(0)} aria-label="关闭提示" className="text-xs opacity-70 hover:opacity-100">
                <Icon name="close" size={15} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Search + Status filter pills (including on-demand 错词 rule popover) */}
        <div className="bank-toolbar">
          <label className="bank-search-box">
            <Icon name="search" size={15} className="text-[var(--ink-muted)]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜英文或中文"
              aria-label="搜索单词"
              className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-[var(--ink-muted)]"
            />
          </label>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `全部 ${summary.total}`],
                ['tricky', `错词 ${summary.tricky}`],
                ['consolidating', `巩固中 ${summary.consolidating}`],
                ['mastered', `很熟 ${summary.mastered}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                data-testid={key === 'tricky' ? 'bank-tricky-count' : undefined}
                aria-pressed={statusFilter === key}
                onClick={() => setStatusFilter(key)}
                className={`bank-fpill ${statusFilter === key ? 'active' : ''} ${key === 'tricky' && statusFilter !== 'tricky' && summary.tricky > 0 ? 'warn' : ''}`}
              >
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setShowRule((v) => !v)}
              aria-expanded={showRule}
              aria-label="错词规则"
              title="错词规则"
              className="grid h-8 w-8 place-items-center rounded-full border border-[var(--line)] bg-[var(--card)] text-[var(--ink-soft)] hover:text-[var(--brand)]"
            >
              <Icon name="help" size={15} />
            </button>
          </div>
        </div>

        {/* Rule for 错词 — shown ONLY when asked! */}
        {showRule && (
          <p role="note" className="mb-3 rounded-xl border border-[var(--line)] bg-[var(--card)] px-3.5 py-2 text-xs text-[var(--ink-soft)]">
            最近 30 天答错过的词，连续答对 2 次就会移出错词。
          </p>
        )}

        {/* Book & Unit filter strip */}
        {availableBooks.length > 0 && (
          <div className="mb-3 flex flex-col gap-2">
            {availableBooks.length <= 4 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (bookFilter === 'all') return
                    setBookFilter('all')
                    setUnitFilter('all')
                  }}
                  className={`bank-bchip ${bookFilter === 'all' ? 'active' : ''}`}
                >
                  全部教材
                </button>
                {availableBooks.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      if (bookFilter === b.id) return
                      setBookFilter(b.id)
                      setUnitFilter('all')
                    }}
                    className={`bank-bchip max-w-full truncate ${bookFilter === b.id ? 'active' : ''}`}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            ) : (
              <BookPicker
                books={availableBooks}
                value={bookFilter === 'all' ? '' : bookFilter}
                onChange={(bid) => {
                  setBookFilter(bid || 'all')
                  setUnitFilter('all')
                }}
                label="按教材筛选"
                allOptionLabel="全部教材"
                preferredBookIds={
                  home?.currentBookId && availableBooks.some((b) => b.id === home.currentBookId)
                    ? [home.currentBookId]
                    : []
                }
                preferredLabel="当前教材"
                preferredBadge="当前"
                collapsible
                defaultOpen={false}
              />
            )}
            {availableUnits.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {availableUnits.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setUnitFilter((cur) => (cur === u.id ? 'all' : u.id))}
                    className={`bank-bchip max-w-full truncate ${unitFilter === u.id ? 'active' : ''}`}
                  >
                    {u.title.split(/\s+/).slice(0, 2).join(' ')}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Word cards grid — ZERO coloured left-edge bars! */}
        {sortedItems.length === 0 ? (
          <div className="growth-empty-card py-8">
            <div className="text-sm font-semibold text-[var(--ink-soft)]">没有匹配的单词</div>
          </div>
        ) : (
          <div className="bank-word-grid">
            {sortedItems.map((w) => {
              const isSel = selectedWord?.wordId === w.wordId
              const shortUnit = (unitTitleMap.get(w.unitId) ?? w.unitId).split(/\s+/).slice(0, 2).join(' ')
              const dots = w.status === 'mastered' ? 3 : w.status === 'consolidating' ? 2 : 1
              return (
                <div
                  key={w.wordId}
                  data-bank-word={w.wordId}
                  data-bank-status={w.status}
                  onClick={() => openWordDrawer(w)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      openWordDrawer(w)
                    }
                  }}
                  className={`bank-wcard ${w.status === 'tricky' ? 'tricky' : ''} ${isSel ? 'selected' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-word truncate text-[18px] font-bold text-ink" lang="en">
                      {w.text}
                    </span>
                    <button
                      type="button"
                      aria-label={`听 ${w.text} 读音`}
                      onClick={(e) => {
                        e.stopPropagation()
                        void playWordAudio(w)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
                      }}
                      className="bank-spk-btn"
                    >
                      <Icon name="speaker" size={14} className={playingId === w.wordId ? 'animate-pulse' : ''} />
                    </button>
                  </div>
                  <div className="truncate text-[13px] text-[var(--ink-soft)]">
                    {w.pos && <span className="mr-1 font-word font-semibold">{w.pos}</span>}
                    {w.zh}
                  </div>
                  <div className="bank-wcard-foot">
                    {w.status === 'tricky' ? (
                      <span className="rounded-full bg-[#f8e4dc] px-2 py-0.5 text-[11px] font-bold text-[var(--terra-ink)] tabular-nums">
                        错 {w.wrongCount} 次
                      </span>
                    ) : (
                      <span className="inline-flex gap-1" aria-label={w.status === 'mastered' ? '很熟' : '巩固中'}>
                        {[1, 2, 3].map((n) => (
                          <i key={n} className={`bank-ld ${n <= dots ? 'on' : ''}`} />
                        ))}
                      </span>
                    )}
                    <span className="truncate text-[11px] text-[var(--ink-muted)]">{shortUnit}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Word Detail Drawer / Bottom Sheet */}
      {selectedWord && (
        <>
          <div
            className="bank-drawer-scrim lg:hidden"
            onClick={closeWordDrawer}
            aria-hidden="true"
          />
          <aside
            ref={drawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal={isOverlayDrawer || undefined}
            aria-label={`${selectedWord.text} 的记录`}
            className="bank-drawer outline-none"
            data-testid="word-history-drawer"
          >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="leading-none" lang="en">
                  {currentPackWord ? (
                    <JoinedWord word={currentPackWord.word} size="sm" />
                  ) : (
                    <span className="font-word text-3xl font-bold text-ink">{selectedWord.text}</span>
                  )}
                </h2>
                <button
                  type="button"
                  aria-label={`听 ${selectedWord.text} 读音`}
                  onClick={() => void playWordAudio(selectedWord)}
                  className="bank-spk-btn !h-9 !w-9"
                >
                  <Icon name="speaker" size={17} />
                </button>
              </div>
              <div className="mt-1.5 text-[13.5px] text-[var(--ink-soft)]">
                {selectedWord.pos && <b className="mr-1 font-word">{selectedWord.pos}</b>}
                {selectedWord.zh}
              </div>
            </div>
            <button
              type="button"
              onClick={closeWordDrawer}
              aria-label="关闭单词详情"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--bg-deep)] hover:text-ink"
            >
              <Icon name="close" size={17} />
            </button>
          </div>

          <div className="mt-3.5 flex items-center gap-3 rounded-2xl border border-[#e7e0ce] bg-[#faf6ea] p-3">
            {currentPackWord?.word.image && (
              <img
                src={assetUrl(currentPackWord.word.image)}
                alt=""
                width={72}
                height={72}
                className="h-[72px] w-[72px] shrink-0 rounded-xl bg-white object-contain p-1"
                draggable={false}
              />
            )}
            <div className="min-w-0 text-xs text-[var(--ink-soft)]">
              <div className="truncate font-semibold text-ink">
                {bookNameMap.get(selectedWord.bookId) ?? selectedWord.bookId} ·{' '}
                {unitTitleMap.get(selectedWord.unitId) ?? selectedWord.unitId}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {selectedWord.status === 'tricky' ? (
                  <span className="rounded-full bg-[#f8e4dc] px-2.5 py-0.5 font-bold text-[var(--terra-ink)]">错词</span>
                ) : selectedWord.status === 'mastered' ? (
                  <span className="rounded-full bg-[#e8f3e3] px-2.5 py-0.5 font-bold text-[#2f6c2a]">很熟</span>
                ) : (
                  <span className="rounded-full bg-[#fdf4d8] px-2.5 py-0.5 font-bold text-[#8a5e0f]">巩固中</span>
                )}
              </div>
              {selectedWord.nextReviewAt && (
                <div className="mt-1.5 tabular-nums">{chinaTodayYmd(new Date(selectedWord.nextReviewAt)) < today ? '现在就可以复习' : '下次复习：' + formatShortDate(selectedWord.nextReviewAt)}</div>
              )}
            </div>
          </div>

          {currentPackWord?.word.exampleSentenceId && (() => {
            const sent = currentPackWord.pack.texts.flatMap((t) => t.sentences).find((s) => s.id === currentPackWord.word.exampleSentenceId)
            if (!sent) return null
            return (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="font-word text-[13.5px] font-bold text-ink" lang="en">
                    {sent.text}
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--ink-soft)]">{sent.zh}</div>
                </div>
                {sent.audio && (
                  <button
                    type="button"
                    aria-label="听例句"
                    onClick={() => void play(assetUrl(sent.audio!)).catch(() => undefined)}
                    className="bank-spk-btn shrink-0"
                  >
                    <Icon name="speaker" size={14} />
                  </button>
                )}
              </div>
            )
          })()}

          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between text-xs font-bold text-[var(--ink-soft)]">
              <span>它和我的记录</span>
              {history && (
                <span className="text-[var(--brand)] tabular-nums">练过 {history.totalAttempts} 次</span>
              )}
            </div>

            {historyLoading && !history ? (
              <p role="status" className="py-3 text-xs text-[var(--ink-muted)]">
                正在读取记录…
              </p>
            ) : historyError ? (
              <div role="alert" className="flex items-center justify-between gap-2 py-2 text-xs text-[var(--terra-ink)]">
                <span>记录暂时没加载出来</span>
                <button
                  type="button"
                  onClick={() => setHistoryReloadTick((n) => n + 1)}
                  className="font-bold text-[var(--brand)] underline"
                >
                  再试一次
                </button>
              </div>
            ) : history && history.events.length > 0 ? (
              <ul className="max-h-[240px] divide-y divide-dashed divide-[#ece5d5] overflow-y-auto pr-1">
                {history.events.slice(0, 12).map((ev, i) => (
                  <li key={`${ev.occurredAt}-${ev.kind}-${i}`} className="flex items-start gap-2.5 py-2 text-xs">
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${ev.correct ? 'bg-[var(--meadow-green)]' : 'bg-[#c2654c]'}`}
                    />
                    <div className="min-w-0 flex-1">
                      <span className="font-bold text-ink">
                        {formatShortDate(ev.occurredAt)} · {EVENT_LABELS[ev.kind] ?? ev.kind}
                      </span>{' '}
                      {ev.correct ? (
                        <span className="font-semibold text-[#2f6c2a]">答对</span>
                      ) : ev.typedAnswer ? (
                        <span className="font-semibold text-[var(--terra-ink)]">
                          写成了 <span className="font-word">{ev.typedAnswer}</span>
                        </span>
                      ) : (
                        <span className="font-semibold text-[var(--terra-ink)]">答错</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-2 text-xs text-[var(--ink-muted)]">还没有作答记录</p>
            )}
          </div>

          <button
            type="button"
            onClick={() => startPractice([selectedWord], `${selectedWord.text} 练习`, selectedWord.status === 'tricky' ? 2 : 1)}
            className="pupil-note-btn primary mt-4 w-full gap-1.5"
          >
            <Icon name="bolt" size={15} />
            现在练这个词
          </button>
        </aside>
        </>
      )}
    </div>
  )
}
