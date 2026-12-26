import { ReturnLink } from './pupilBack'
import { useOutboxSummary } from '../lib/outbox'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BookPicker } from '../components/BookPicker'
import { Icon } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { api, ApiFailure, call } from '../lib/api'
import { play } from '../lib/audio'
import { assetUrl, clearIndexCache, loadIndex, loadPack, type Pack } from '../lib/content'
import { progressStore, useSession } from '../lib/session'
import { hasTextbookPreview } from '../preview/available'
import { hasFinishedReading } from '../preview/readingProgress'
import { startOrResumeUnitDictation } from './pupilData'
import { StudentShell } from './StudentShell'

/**
 * 自学 (`/books`):
 * All books the pupil has (top book switch pills persisting via PUT /me/current-book),
 * units of the active book, each opening its UnitHubPage (`/books/:bookId/units/:unitId`).
 */
export function SelfStudyPage() {
  const home = useSession((s) => s.home)
  const { entries } = useOutboxSummary(useSession(s => s.student?.id))
  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [catErr, setCatErr] = useState(false)
  const [switchingBook, setSwitchingBook] = useState<string | null>(null)
  const [switchErr, setSwitchErr] = useState<string | null>(null)
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null)

  useEffect(() => {
    void useSession.getState().loadHome()
  }, [])

  const books = useMemo(() => home?.books ?? [], [home])
  const grantedKey = books.map((b) => b.bookId).sort().join(',')

  useEffect(() => {
    let live = true
    async function load() {
      let cat = await loadIndex()
      if (!live) return
      const catKey = [...new Set(cat.units.map((u) => u.book.id))].sort().join(',')
      if (grantedKey !== '' && catKey !== grantedKey) {
        clearIndexCache()
        cat = await loadIndex()
      }
      if (live) {
        setIndex(cat)
        setCatErr(false)
      }
    }
    void load().catch(() => {
      if (live) setCatErr(true)
    })
    return () => {
      live = false
    }
  }, [grantedKey])

  const activeBookId = useMemo(() => {
    if (selectedBookId && books.some((b) => b.bookId === selectedBookId)) return selectedBookId
    if (home?.currentBookId && books.some((b) => b.bookId === home.currentBookId)) return home.currentBookId
    return books[0]?.bookId ?? null
  }, [selectedBookId, books, home?.currentBookId])

  const activeBook = books.find((b) => b.bookId === activeBookId) ?? null
  const units = useMemo(
    () => (index?.units ?? []).filter((u) => u.book.id === activeBookId).sort((a, b) => a.unit.order - b.unit.order),
    [index, activeBookId],
  )

  const selectBook = async (bookId: string) => {
    if (bookId === activeBookId) return
    setSelectedBookId(bookId)
    if (bookId === home?.currentBookId) return
    setSwitchingBook(bookId)
    setSwitchErr(null)
    try {
      await call(api.PUT('/me/current-book', { body: { bookId } }))
      await useSession.getState().loadHome()
    } catch (e) {
      setSelectedBookId(null)
      setSwitchErr(e instanceof ApiFailure ? e.message : '换书没有成功，请再试一次。')
    } finally {
      setSwitchingBook(null)
    }
  }

  return (
    <StudentShell>
      <main className="self-study-page" aria-labelledby="self-study-title">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 id="self-study-title" className="font-display text-[24px] font-bold text-ink">
            自学
          </h1>
          {activeBook && (
            <div className="flex flex-wrap items-center gap-2">
              <Link state={{ from: '/books' }} to="/dictation/demo?return=%2Fbooks" className="self-study-sub-btn">
                <Icon name="headphones" size={15} />
                自由练听写
              </Link>
              <Link
                to={`/books/${activeBook.bookId}/words`}
                state={{ from: '/books' }}
                className="self-study-sub-btn"
              >
                <Icon name="book" size={15} />
                本册词表
              </Link>
              <Link state={{ from: '/books' }} to={`/print?book=${activeBook.bookId}`} className="self-study-sub-btn">
                <Icon name="printer" size={15} />
                打印词表
              </Link>
            </div>
          )}
        </header>

        {switchErr && (
          <p role="alert" className="mb-3 rounded-xl bg-[var(--terra-soft)] px-4 py-2 text-xs font-semibold text-[var(--terra-ink)]">
            {switchErr}
          </p>
        )}

        {/* Book switcher: flat pills for 1..4 books; grade-first BookPicker when pupil has many books */}
        {books.length > 0 && (
          books.length <= 4 ? (
            <div className="mb-4 flex flex-wrap items-center gap-2" role="tablist" aria-label="我的教材">
              {books.map((b) => {
                const active = b.bookId === activeBookId
                return (
                  <button
                    key={b.bookId}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={switchingBook !== null}
                    onClick={() => void selectBook(b.bookId)}
                    className={`book-pill max-w-full ${active ? 'active' : ''}`}
                  >
                    <span className="truncate">{b.bookName}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="mb-4 rounded-2xl border border-[var(--line)] bg-card p-3.5">
              <BookPicker
                books={books.map((b) => ({ id: b.bookId, name: b.bookName }))}
                value={activeBookId ?? ''}
                onChange={(bid) => void selectBook(bid)}
                label="我的教材"
                preferredBookIds={home?.currentBookId ? [home.currentBookId] : []}
                preferredLabel="当前教材"
                preferredBadge="当前"
                disabled={switchingBook !== null}
                collapsible
                defaultOpen={false}
              />
            </div>
          )
        )}

        {/* Book progress summary bar — single count + fresh green bar */}
        {activeBook && (() => {
          const masteredCount = activeBook.wordCounts.mastered + activeBook.wordCounts.graduated
          const totalCount = activeBook.wordCounts.total
          const pct = totalCount > 0 ? Math.round((masteredCount / totalCount) * 100) : 0
          return (
            <section className="self-study-book-bar mb-4" aria-label={`${activeBook.bookName}掌握进度`}>
              <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-soft)]">
                <span>{activeBook.bookName}</span>
                <span className="tabular-nums">
                  已掌握 {masteredCount} / {totalCount} 词
                </span>
              </div>
              <div
                className="self-study-progress-track"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${activeBook.bookName}：已掌握 ${masteredCount} / ${totalCount} 词`}
              >
                <span style={{ width: `${masteredCount <= 0 ? 0 : pct}%` }} />
              </div>
            </section>
          )
        })()}

        {!home ? (
          <p role="status" className="py-6 text-sm text-[var(--ink-soft)]">
            正在加载教材…
          </p>
        ) : books.length === 0 ? (
          <div className="pupil-empty-note">
            <div>
              <div className="text-[15px] font-bold text-ink">还没有开通教材</div>
              <div className="mt-1 text-xs text-[var(--ink-soft)]">请老师为你开通教材后，就能在这里按单元点读、学单词和听写啦。</div>
            </div>
          </div>
        ) : catErr ? (
          <p role="alert" className="rounded-xl bg-[var(--terra-soft)] p-4 text-sm text-[var(--terra-ink)]">
            单元目录暂时没加载出来，检查网络后再试。
          </p>
        ) : !index ? (
          <p role="status" className="py-6 text-sm text-[var(--ink-soft)]">
            正在加载单元…
          </p>
        ) : units.length === 0 ? (
          <p className="py-6 text-sm text-[var(--ink-soft)]">这册教材暂时没有单元。</p>
        ) : (
          <div className="self-study-unit-grid">
            {units.map((u) => {
              const state = home.units.find((x) => x.unitId === u.unit.id)
              const readDone = !!state?.position?.readCompleted || hasFinishedReading(state?.position?.reading) || entries.some(e => e.kind === 'progress' && !e.taskId && e.unitId === u.unit.id && e.body.readingComplete)
              const mastered = (state?.wordCounts?.mastered ?? 0) + (state?.wordCounts?.graduated ?? 0)
              const total = state?.wordCounts?.total ?? u.wordCount
              const completed = state?.status === 'completed'
              const started = !completed && (mastered > 0 || !!progressStore.load(u.unit.id))

              return (
                <Link
                  key={u.unit.id}
                  to={`/books/${u.book.id}/units/${u.unit.id}`}
                  state={{ from: '/books' }} data-unit-id={u.unit.id}
                  className="self-study-unit-card"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-display text-[16px] font-bold text-ink">{u.unit.title}</span>
                    </div>
                    <div className="mt-1 text-xs text-[var(--ink-soft)] tabular-nums">
                      {mastered > 0 ? `已掌握 ${mastered} / ${total} 词` : `${total} 词`}
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className={`pupil-mod-chip ${readDone ? 'done' : 'empty'}`}>
                        <Icon name={readDone ? 'check-circle' : 'mod-read'} size={12} />
                        点读
                      </span>
                      <span className={`pupil-mod-chip ${completed ? 'done' : started ? 'prog' : 'empty'}`}>
                        <Icon name={completed ? 'check-circle' : started ? 'prog-circle' : 'mod-learn'} size={12} />
                        单词
                      </span>
                      <span className="pupil-mod-chip empty">
                        <Icon name="mod-dictate" size={12} />
                        听写
                      </span>
                    </div>
                  </div>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#e8f1e2] text-[var(--brand)]">
                    <Icon name="arrow-right" size={18} />
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </main>
    </StudentShell>
  )
}

/**
 * Unit Hub (`/books/:bookId/units/:unitId`):
 * One unit opened = 点读, 单词, 听写 (selfCheck via POST /me/dictations/start),
 * plus the unit word list with pronunciation playback below.
 */
export function UnitHubPage() {
  const { bookId = '', unitId = '' } = useParams()
  const navigate = useNavigate()
  const home = useSession((s) => s.home)
  const { entries } = useOutboxSummary(useSession(s => s.student?.id))

  const [pack, setPack] = useState<Pack | null>(null)
  const [packErr, setPackErr] = useState(false)
  const [dictBusy, setDictBusy] = useState(false)
  const [dictErr, setDictErr] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void loadPack(unitId).then(
      (p) => {
        if (live) {
          setPack(p)
          setPackErr(false)
        }
      },
      () => {
        if (live) setPackErr(true)
      },
    )
    return () => {
      live = false
    }
  }, [unitId])

  const unitState = home?.units.find((u) => u.unitId === unitId)
  const book = home?.books.find((b) => b.bookId === bookId)
  const readDone = !!unitState?.position?.readCompleted || hasFinishedReading(unitState?.position?.reading) || entries.some(e => e.kind === 'progress' && !e.taskId && e.unitId === unitId && e.body.readingComplete)
  const mastered = (unitState?.wordCounts?.mastered ?? 0) + (unitState?.wordCounts?.graduated ?? 0)
  const total = unitState?.wordCounts?.total ?? pack?.words.length ?? 0
  const learnDone = unitState?.status === 'completed' || (total > 0 && mastered >= total)
  const returnPath = `/books/${encodeURIComponent(bookId)}/units/${encodeURIComponent(unitId)}`

  const openRead = () => {
    if (hasTextbookPreview(bookId)) {
      navigate(`/books/${bookId}/preview?unit=${encodeURIComponent(unitId)}&return=${encodeURIComponent(returnPath)}`, { state: { from: returnPath } })
    } else {
      navigate(`/read/${encodeURIComponent(unitId)}?return=${encodeURIComponent(returnPath)}`, { state: { from: returnPath } })
    }
  }

  const openLearn = () => {
    navigate(`/unit/${encodeURIComponent(unitId)}?return=${encodeURIComponent(returnPath)}`, { state: { from: returnPath } })
  }

  const openDictation = async () => {
    if (dictBusy) return
    setDictBusy(true)
    setDictErr(null)
    try {
      const paper = await startOrResumeUnitDictation(unitId)
      if (paper) {
        navigate(`/dictation/${paper.id}?return=${encodeURIComponent(returnPath)}`, { state: { from: returnPath } })
      } else {
        setDictErr('这个单元暂时还没有可听写的单词。')
      }
    } catch (e) {
      setDictErr(e instanceof ApiFailure ? e.message : '听写暂时打不开，请再试一次。')
    } finally {
      setDictBusy(false)
    }
  }

  return (
    <StudentShell>
      <main className="self-study-page" aria-labelledby="unit-hub-title">
        <ReturnLink fallback="/books" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline">
          <Icon name="arrow-left" size={16} />
          返回自学
        </ReturnLink>

        <header className="mb-5 flex flex-wrap items-end justify-between gap-2">
          <div>
            {book && <div className="text-xs font-semibold text-[var(--ink-soft)]">{book.bookName}</div>}
            <h1 id="unit-hub-title" className="font-display text-[24px] font-bold text-ink">
              {pack?.unit.title ?? unitState?.unitTitle ?? unitId}
            </h1>
          </div>
          <div className="text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
            共 {total} 词 · 已掌握 {mastered} 词
          </div>
        </header>

        {dictErr && (
          <p role="alert" className="mb-4 rounded-xl bg-[var(--terra-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--terra-ink)]">
            {dictErr}
          </p>
        )}

        {/* Three modules: 点读, 单词, 听写 */}
        <section className="unit-hub-modules" aria-label="单元学习模块">
          <button type="button" onClick={openRead} className="unit-hub-mod-card">
            <span className={`unit-hub-mod-ico ${readDone ? 'done' : ''}`}>
              <Icon name="mod-read" size={24} />
            </span>
            <div className="min-w-0 flex-1 text-left">
              <div className="text-[16px] font-bold text-ink">点读</div>
              <div className="mt-0.5 text-xs text-[var(--ink-soft)]">
                {readDone ? '已完成点读' : '听读课文和例句'}
              </div>
            </div>
            <span className="pupil-note-btn secondary">{readDone ? '再听一遍' : '开始'}</span>
          </button>

          <button type="button" onClick={openLearn} className="unit-hub-mod-card">
            <span className={`unit-hub-mod-ico ${learnDone ? 'done' : ''}`}>
              <Icon name="mod-learn" size={24} />
            </span>
            <div className="min-w-0 flex-1 text-left">
              <div className="text-[16px] font-bold text-ink">单词</div>
              <div className="mt-0.5 text-xs text-[var(--ink-soft)]">
                {learnDone ? `已掌握 ${mastered}/${total} 词` : mastered > 0 ? `已掌握 ${mastered}/${total} 词` : '认读、拼读与拼写'}
              </div>
            </div>
            <span className={`pupil-note-btn ${learnDone ? 'secondary' : 'primary'}`}>
              {learnDone ? '再练一遍' : mastered > 0 ? '继续' : '开始'}
            </span>
          </button>

          <button type="button" disabled={dictBusy} onClick={() => void openDictation()} className="unit-hub-mod-card">
            <span className="unit-hub-mod-ico">
              <Icon name="mod-dictate" size={24} />
            </span>
            <div className="min-w-0 flex-1 text-left">
              <div className="text-[16px] font-bold text-ink">听写</div>
              <div className="mt-0.5 text-xs text-[var(--ink-soft)]">
                听读默写，自查对答案
              </div>
            </div>
            <span className="pupil-note-btn secondary">{dictBusy ? '准备中…' : '开始'}</span>
          </button>
        </section>

        {/* Unit Word List */}
        <section className="mt-6 rounded-2xl border border-[var(--line)] bg-card p-4 sm:p-5" aria-labelledby="unit-words-heading">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="unit-words-heading" className="text-[15.5px] font-bold text-ink">
              本单元词表
            </h2>
            {bookId && (
              <Link state={{ from: returnPath }} to={`/print?book=${bookId}`} className="text-xs font-semibold text-[var(--brand)] hover:underline">
                打印词表
              </Link>
            )}
          </div>

          {packErr ? (
            <p role="alert" className="text-sm text-[var(--terra-ink)]">
              词表暂时加载失败，请检查网络。
            </p>
          ) : !pack ? (
            <p role="status" className="text-sm text-[var(--ink-soft)]">
              正在加载词表…
            </p>
          ) : (
            <UnitWordList pack={pack} />
          )}
        </section>
      </main>
    </StudentShell>
  )
}

/**
 * Shared unit word list with pronunciation playback, reused directly by BOTH
 * pupil (`UnitHubPage`) and teacher (`ContentPage`). Purely read-only (zero writes).
 */
export function UnitWordList({ pack }: { pack: Pack }) {
  const [playingWordId, setPlayingWordId] = useState<string | null>(null)

  const playWord = async (wordId: string, audio?: string) => {
    if (!audio) return
    setPlayingWordId(wordId)
    try {
      await play(assetUrl(audio))
    } catch {
      /* ignore audio error */
    } finally {
      setPlayingWordId(null)
    }
  }

  return (
    <ul className="divide-y divide-[#f0eadc]" data-component="unit-word-list">
      {pack.words.map((w) => (
        <li key={w.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => void playWord(w.id, w.audio)}
              aria-label={`朗读 ${w.text}`}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#e8f1e2] text-[var(--brand)] hover:brightness-95"
            >
              <Icon name="speaker" size={15} className={playingWordId === w.id ? 'animate-pulse' : ''} />
            </button>
            <div className="min-w-0">
              <span className="font-word text-[16px] font-bold text-ink">{w.text}</span>
              {w.ipa && <span className="ml-2 font-word text-xs text-[var(--ink-muted)]">{w.ipa}</span>}
            </div>
          </div>
          <div className="shrink-0 text-right text-sm text-[var(--ink-soft)]">
            {w.pos && <span className="mr-1.5 font-word text-xs text-[var(--ink-muted)]">{w.pos}</span>}
            <span>{w.zh}</span>
          </div>
        </li>
      ))}
    </ul>
  )
}
