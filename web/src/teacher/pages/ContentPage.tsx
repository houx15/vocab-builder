import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BLOCK_LABEL, blockStyle } from '../../components/Block'
import {
  ActionButton,
  Drawer,
  EmptyState,
  ErrorState,
  FilterChip,
  LoadingState,
  MODULE_META,
  type ModuleKey,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { assetUrl, type Pack, type Word } from '../../lib/content'
import { hasTextbookPreview } from '../../preview/available'
import { loadPreview, type Preview, type PreviewUnit } from '../../preview/content'
import {
  booksOf,
  changeBookAccess,
  useAction,
  useBookAccess,
  useContentIndex,
  useGroups,
  usePack,
  useStudents,
  useTeacherBase,
} from '../data'

type WordStep = 'S1' | 'S3' | 'S5'

export function ContentPage() {
  const base = useTeacherBase()
  const [params, setParams] = useSearchParams()
  const idxQ = useContentIndex()
  const idx = idxQ.data
  const books = useMemo(() => booksOf(idx), [idx])

  const unitParam = params.get('unit')
  const unitEntry = idx?.units.find((u) => u.unit.id === unitParam)
  const bookId = params.get('book') ?? unitEntry?.book.id ?? books[0]?.id ?? null
  const bookUnits = useMemo(
    () => (idx?.units ?? []).filter((u) => u.book.id === bookId).sort((a, b) => a.unit.order - b.unit.order),
    [idx, bookId],
  )
  const unitId = unitEntry && unitEntry.book.id === bookId ? unitEntry.unit.id : (bookUnits[0]?.unit.id ?? null)
  const packQ = usePack(unitId)

  const [tab, setTab] = useState<ModuleKey>('read')
  const [authOpen, setAuthOpen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const audio = useSharedAudio()

  if (idxQ.error && !idx) return <ErrorState message={idxQ.error} />
  if (!idx) return <LoadingState label="正在加载教材目录…" />

  const currentBook = books.find((b) => b.id === bookId)
  const currentUnit = bookUnits.find((u) => u.unit.id === unitId)

  return (
    <div className="mx-auto max-w-[1220px]">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">教材</h1>
        <div className="flex flex-wrap items-center gap-2">
          {bookId && (
            <Link
              to={`${base}/print?book=${encodeURIComponent(bookId)}${unitId ? `&units=${encodeURIComponent(unitId)}` : ''}`}
              className="y-btn y-btn-secondary"
            >
              打印词表
            </Link>
          )}
          {bookId && (
            <ActionButton variant="secondary" onClick={() => setAuthOpen(true)}>
              <Icon name="lock-open" size={16} />
              授权给班级
            </ActionButton>
          )}
          {unitId && (
            <Link to={`${base}/assign?unit=${encodeURIComponent(unitId)}`} className="y-btn y-btn-primary">
              <Icon name="plus" size={16} />
              布置此单元
            </Link>
          )}
        </div>
      </header>

      {flash && (
        <div className="mb-4 flex items-center justify-between rounded-xl bg-[var(--brand-soft)] px-4 py-2.5 text-sm font-medium text-[var(--brand)]">
          <span>{flash}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-bold hover:underline">
            关闭
          </button>
        </div>
      )}

      {/* Book pills */}
      <div className="mb-2.5 flex flex-wrap gap-2" role="tablist" aria-label="教材册别">
        {books.map((b) => (
          <FilterChip
            key={b.id}
            active={b.id === bookId}
            onClick={() => setParams({ book: b.id }, { replace: true })}
          >
            {b.name}
          </FilterChip>
        ))}
      </div>

      {/* Unit pills */}
      <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="单元列表">
        {bookUnits.map((u) => {
          const active = u.unit.id === unitId
          return (
            <button
              key={u.unit.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setParams({ book: u.book.id, unit: u.unit.id }, { replace: true })}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors tabular-nums ${
                active
                  ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                  : 'border-transparent bg-[#ece7da] text-[var(--ink-soft)] hover:bg-[#e4decb] hover:text-ink'
              }`}
            >
              <span className="font-word">{u.unit.title}</span>
              <span className="opacity-75">{u.wordCount} 词</span>
            </button>
          )
        })}
      </div>

      {!unitId ? (
        <div className="y-card p-6">
          <EmptyState icon="textbook" title="这一册还没有单元" />
        </div>
      ) : packQ.error && !packQ.data ? (
        <ErrorState message={packQ.error} />
      ) : !packQ.data || packQ.data.unit.id !== unitId ? (
        <LoadingState label="正在加载单元内容…" />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_416px]">
          {/* Left: Student-perspective interactive read-only preview */}
          <section className="y-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
              <div className="flex items-center gap-1.5" role="tablist" aria-label="模块视角">
                {(['read', 'learn', 'dictate'] as ModuleKey[]).map((m) => {
                  const active = tab === m
                  return (
                    <button
                      key={m}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(m)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                        active
                          ? 'border-[var(--brand)] bg-card text-[var(--brand)] shadow-xs'
                          : 'border-transparent text-[var(--ink-soft)] hover:bg-[#f2ede1] hover:text-ink'
                      }`}
                    >
                      <Icon name={MODULE_META[m].icon} size={15} />
                      {MODULE_META[m].label}
                    </button>
                  )
                })}
              </div>
              <span className="rounded-full bg-[#f0ece0] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--ink-muted)]">
                学生视角
              </span>
            </div>

            <div className="p-4">
              {tab === 'read' && (
                <ReadPreview bookId={bookId!} pack={packQ.data} audio={audio} />
              )}
              {tab === 'learn' && <LearnPreview pack={packQ.data} audio={audio} />}
              {tab === 'dictate' && <DictatePreview pack={packQ.data} audio={audio} />}

              {/* Compact bottom preview cards of the other two modules */}
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {tab !== 'read' && (
                  <button
                    type="button"
                    onClick={() => setTab('read')}
                    className="flex flex-col gap-2 rounded-2xl border border-[var(--line)] bg-[#faf7ef] p-3.5 text-left transition-colors hover:border-[var(--brand)]/50"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-ink">点读 · 课文朗读</span>
                      <span className="text-[var(--ink-muted)] tabular-nums">
                        {packQ.data.texts.reduce((n, t) => n + t.sentences.length, 0)} 句
                      </span>
                    </div>
                    <div className="truncate font-word text-sm text-[var(--ink-soft)]">
                      {packQ.data.texts[0]?.sentences[0]?.text ?? currentUnit?.unit.title}
                    </div>
                  </button>
                )}

                {tab !== 'learn' && packQ.data.words[0] && (
                  <button
                    type="button"
                    onClick={() => setTab('learn')}
                    className="flex flex-col gap-2 rounded-2xl border border-[var(--line)] bg-[#faf7ef] p-3.5 text-left transition-colors hover:border-[var(--brand)]/50"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-ink">单词 · 拼读拆分</span>
                      <span className="text-[var(--ink-muted)]">6 步</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {packQ.data.words[0].phonics.map((b, i) => (
                        <span
                          key={i}
                          style={blockStyle(b.type)}
                          className="rounded-md px-2 py-0.5 font-word text-xs font-bold"
                        >
                          {b.grapheme}
                        </span>
                      ))}
                      <span className="ml-1 text-xs text-[var(--ink-soft)]">
                        {packQ.data.words[0].zh}
                      </span>
                    </div>
                  </button>
                )}

                {tab !== 'dictate' && (
                  <button
                    type="button"
                    onClick={() => setTab('dictate')}
                    className="flex flex-col gap-2 rounded-2xl border border-[var(--line)] bg-[#faf7ef] p-3.5 text-left transition-colors hover:border-[var(--brand)]/50"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-ink">听写 · 纸笔格</span>
                      <span className="text-[var(--ink-muted)] tabular-nums">{packQ.data.words.length} 词</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {packQ.data.words.slice(0, 3).map((w, i) => (
                        <div key={w.id} className="truncate rounded-lg border border-[var(--line)] bg-card px-2 py-1 text-[11px]">
                          <div className="truncate font-word font-bold text-ink">
                            {i + 1}. {w.text}
                          </div>
                          <div className="truncate text-[var(--ink-muted)]">{w.zh}</div>
                        </div>
                      ))}
                    </div>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Right: Complete unit word list */}
          <aside className="y-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <h2 className="text-[15.5px] font-bold text-ink tabular-nums">
                本单元词表（{packQ.data.words.length} 词）
              </h2>
            </div>

            <ul className="divide-y divide-[#f0eadc]">
              {packQ.data.words.map((w) => {
                const playing = audio.playing === `word:${w.id}`
                return (
                  <li key={w.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="font-word text-[16px] font-bold text-ink">{w.text}</span>
                        {w.ipa && <span className="font-word text-xs text-[var(--ink-muted)]">{w.ipa}</span>}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--ink-soft)]">
                        {w.pos ? `${w.pos} ` : ''}
                        {w.zh}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="hidden flex-wrap justify-end gap-1 sm:flex" aria-label="拼读拆分">
                        {w.phonics.map((b, i) => (
                          <span
                            key={i}
                            style={blockStyle(b.type)}
                            title={BLOCK_LABEL[b.type]}
                            className="rounded-md px-1.5 py-0.5 font-word text-xs font-bold leading-tight"
                          >
                            {b.grapheme}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        aria-label={`朗读 ${w.text}`}
                        onClick={() => audio.play(`word:${w.id}`, assetUrl(w.audio), 1)}
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-colors ${
                          playing
                            ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                            : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)]'
                        }`}
                      >
                        <Icon name="speaker" size={14} />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </aside>
        </div>
      )}

      {authOpen && bookId && currentBook && (
        <BookAccessDrawer
          bookId={bookId}
          bookName={currentBook.name}
          onClose={() => setAuthOpen(false)}
          onChanged={(msg) => setFlash(msg)}
        />
      )}
    </div>
  )
}

/** Shared audio player with selectable playback rate; strictly read-only. */
function useSharedAudio() {
  const ref = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)

  useEffect(() => () => ref.current?.pause(), [])

  const play = (key: string, url: string, rate = 1) => {
    ref.current ??= new Audio()
    const el = ref.current
    if (playing === key && !el.paused) {
      el.pause()
      setPlaying(null)
      return
    }
    el.onended = () => setPlaying(null)
    el.onerror = () => setPlaying(null)
    el.src = url
    el.playbackRate = rate
    setPlaying(key)
    el.play().catch(() => setPlaying(null))
  }

  return { playing, play }
}
type SharedAudio = ReturnType<typeof useSharedAudio>

function ReadPreview({ bookId, pack, audio }: { bookId: string; pack: Pack; audio: SharedAudio }) {
  const [rate, setRate] = useState<0.8 | 1>(1)
  const [activeSentenceId, setActiveSentenceId] = useState<string | null>(
    pack.texts[0]?.sentences[0]?.id ?? null,
  )
  const [previewState, setPreviewState] = useState<{ bookId: string; book: Preview; base: string } | null>(null)
  const [pageIdx, setPageIdx] = useState(0)

  // If the book has a point-reading textbook page edition, load it read-only
  useEffect(() => {
    if (!hasTextbookPreview(bookId)) return
    const ac = new AbortController()
    loadPreview(bookId, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted) {
          setPreviewState({ bookId, book: res.book, base: res.base })
          setPageIdx(0)
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) setPreviewState(null)
      })
    return () => ac.abort()
  }, [bookId])

  const previewData = previewState?.bookId === bookId ? previewState : null

  const previewUnit: PreviewUnit | undefined = useMemo(() => {
    if (!previewData) return undefined
    return (
      previewData.book.units.find((u) => u.id === pack.unit.id) ??
      previewData.book.units[pack.unit.order - 1] ??
      previewData.book.units[0]
    )
  }, [previewData, pack.unit.id, pack.unit.order])

  const previewPages = useMemo(() => {
    if (!previewData || !previewUnit) return []
    const pageNums = [...new Set(previewUnit.sections.flatMap((s) => s.sentences.map((x) => x.pdfPage)))]
    return pageNums
      .map((num) => ({ num, page: previewData.book.pages[String(num)] }))
      .filter((x) => !!x.page)
  }, [previewData, previewUnit])

  const wordSet = useMemo(
    () => new Set(pack.words.map((w) => w.text.toLowerCase())),
    [pack.words],
  )

  // Real interactive point-reading page (zero writes!)
  if (previewData && previewUnit && previewPages.length > 0) {
    const cur = previewPages[Math.min(pageIdx, previewPages.length - 1)]
    const pageSentences = previewUnit.sections.flatMap((s) =>
      s.sentences.filter((sent) => sent.pdfPage === cur.num),
    )
    return (
      <div className="rounded-2xl border border-[var(--line)] bg-[#fffdf8] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full bg-[var(--brand-soft)] px-3 py-1 font-word text-xs font-bold text-[var(--brand)]">
            {pack.unit.title}
          </span>
          <div className="flex items-center gap-2 text-xs text-[var(--ink-soft)] tabular-nums">
            <span>
              第 {Math.min(pageIdx, previewPages.length - 1) + 1} / {previewPages.length} 页 · {pageSentences.length} 句
            </span>
            <button
              type="button"
              onClick={() => setRate((r) => (r === 1 ? 0.8 : 1))}
              className="rounded-full border border-[var(--line-strong)] bg-card px-2.5 py-0.5 font-semibold text-ink hover:border-[var(--brand)]"
            >
              {rate.toFixed(1)}×
            </button>
          </div>
        </div>

        <div className="relative mx-auto max-w-[540px] overflow-hidden rounded-xl border border-[var(--line)]">
          <img
            src={previewData.base + cur.page.image}
            alt={`${pack.unit.title} 教材页`}
            className="block w-full"
          />
          {pageSentences.map((sent) =>
            sent.boxes.map(([x, y, w, h], bi) => {
              const playing = audio.playing === `pv:${sent.id}`
              return (
                <button
                  key={`${sent.id}-${bi}`}
                  type="button"
                  aria-label={`朗读：${sent.text}`}
                  onClick={() => {
                    setActiveSentenceId(sent.id)
                    audio.play(`pv:${sent.id}`, previewData.base + sent.audio, rate)
                  }}
                  style={{
                    left: `${x * 100}%`,
                    top: `${y * 100}%`,
                    width: `${w * 100}%`,
                    height: `${h * 100}%`,
                  }}
                  className={`absolute rounded border transition-colors ${
                    playing
                      ? 'border-[var(--brand)] bg-[var(--brand)]/20'
                      : 'border-transparent hover:border-[var(--brand)]/60 hover:bg-[var(--brand)]/10'
                  }`}
                />
              )
            }),
          )}
        </div>

        {previewPages.length > 1 && (
          <div className="mt-3 flex items-center justify-center gap-2">
            <ActionButton variant="secondary" size="sm" disabled={pageIdx <= 0} onClick={() => setPageIdx((i) => Math.max(0, i - 1))}>
              上一页
            </ActionButton>
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={pageIdx >= previewPages.length - 1}
              onClick={() => setPageIdx((i) => Math.min(previewPages.length - 1, i + 1))}
            >
              下一页
            </ActionButton>
          </div>
        )}
      </div>
    )
  }

  // Story / sentence point-reading view (for books without scanned page overlay, e.g. tb1)
  const allTexts = pack.texts
  const totalSentences = allTexts.reduce((n, t) => n + t.sentences.length, 0)

  if (allTexts.length === 0) {
    return <EmptyState icon="mod-read" title="本单元暂无课文句子" />
  }

  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[#fffdf8] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full bg-[var(--brand-soft)] px-3 py-1 font-word text-xs font-bold text-[var(--brand)]">
          {pack.unit.title}
        </span>
        <div className="flex items-center gap-2 text-xs text-[var(--ink-soft)] tabular-nums">
          <span>{totalSentences} 句可点读</span>
          <button
            type="button"
            onClick={() => setRate((r) => (r === 1 ? 0.8 : 1))}
            className="rounded-full border border-[var(--line-strong)] bg-card px-2.5 py-0.5 font-semibold text-ink hover:border-[var(--brand)]"
          >
            {rate.toFixed(1)}×
          </button>
        </div>
      </div>

      {/* Soft story header banner */}
      <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-[var(--meadow)] px-4 py-3.5">
        <div className="min-w-0">
          <div className="truncate font-word text-lg font-bold text-ink">{allTexts[0].title}</div>
          <div className="mt-0.5 text-xs text-[var(--ink-soft)]">
            {allTexts[0].kind === 'dialogue' ? '对话课文' : '短文朗读'} · 原声 {rate.toFixed(1)}×
          </div>
        </div>
        <img src="/art/sprouts/sprout2-100.png" alt="" className="h-14 w-14 shrink-0 object-contain" />
      </div>

      <div className="flex flex-col gap-2">
        {allTexts.map((txt, ti) => (
          <div key={txt.id} className="flex flex-col gap-2">
            {ti > 0 && (
              <div className="mt-2 font-word text-xs font-bold text-[var(--ink-soft)]">{txt.title}</div>
            )}
            {txt.sentences.map((s, si) => {
              const key = `sent:${s.id}`
              const isPlaying = audio.playing === key
              const isSelected = activeSentenceId === s.id
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    setActiveSentenceId(s.id)
                    audio.play(key, assetUrl(s.audio), rate)
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 transition-colors ${
                    isPlaying || isSelected
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)]/55'
                      : 'border-transparent bg-[#faf7ef] hover:border-[var(--line-strong)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-word text-[15px] leading-snug text-ink">
                      <span className="mr-1.5 font-sans text-xs font-bold text-[var(--ink-muted)] tabular-nums">
                        {si + 1}.
                      </span>
                      {s.speaker && (
                        <span className="mr-1.5 font-sans text-xs font-bold text-[var(--brand)]">{s.speaker}:</span>
                      )}
                      <HighlightedSentence text={s.text} targetWords={wordSet} />
                    </div>
                    <div className="mt-1 text-xs text-[var(--ink-soft)]">{s.zh}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`朗读第 ${si + 1} 句：${s.text}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setActiveSentenceId(s.id)
                      audio.play(key, assetUrl(s.audio), rate)
                    }}
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border transition-colors ${
                      isPlaying
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                        : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:border-[var(--brand)] hover:text-[var(--brand)]'
                    }`}
                  >
                    <Icon name="speaker" size={15} />
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

function HighlightedSentence({ text, targetWords }: { text: string; targetWords: Set<string> }) {
  const tokens = text.split(/([A-Za-z']+)/)
  return (
    <>
      {tokens.map((tok, i) => {
        const hit = /^[A-Za-z']+$/.test(tok) && targetWords.has(tok.toLowerCase())
        return hit ? (
          <mark key={i} className="rounded bg-[#f7e3a3] px-1 py-0.5 font-bold text-ink">
            {tok}
          </mark>
        ) : (
          <span key={i}>{tok}</span>
        )
      })}
    </>
  )
}

function LearnPreview({ pack, audio }: { pack: Pack; audio: SharedAudio }) {
  const [wordIdx, setWordIdx] = useState(0)
  const [step, setStep] = useState<WordStep>('S1')
  const words = pack.words
  const w: Word | undefined = words[Math.min(wordIdx, Math.max(0, words.length - 1))]

  if (!w) return <EmptyState icon="mod-learn" title="本单元暂无单词" />

  const playing = audio.playing === `learn:${w.id}`
  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[#fffdf8] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="学习步骤">
          {(
            [
              { id: 'S1', label: 'S1 认读拼读' },
              { id: 'S3', label: 'S3 挖空补全' },
              { id: 'S5', label: 'S5 听音拼写' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={step === s.id}
              onClick={() => setStep(s.id)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                step === s.id ? 'bg-[var(--brand)] text-[#fffdf8]' : 'bg-[#f0ece0] text-[var(--ink-soft)] hover:text-ink'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--ink-soft)] tabular-nums">
          <button
            type="button"
            disabled={wordIdx <= 0}
            onClick={() => setWordIdx((i) => Math.max(0, i - 1))}
            className="y-btn y-btn-secondary y-btn-sm"
          >
            上一个
          </button>
          <span>
            {Math.min(wordIdx, words.length - 1) + 1} / {words.length}
          </span>
          <button
            type="button"
            disabled={wordIdx >= words.length - 1}
            onClick={() => setWordIdx((i) => Math.min(words.length - 1, i + 1))}
            className="y-btn y-btn-secondary y-btn-sm"
          >
            下一个
          </button>
        </div>
      </div>

      <div className="flex flex-col items-center rounded-2xl bg-[#faf7ef] px-5 py-7 text-center">
        {w.image && (
          <img
            src={assetUrl(w.image)}
            alt={w.zh}
            className="mb-4 h-28 w-28 rounded-2xl bg-card object-contain p-2 shadow-xs"
          />
        )}

        {step === 'S1' && (
          <>
            <div className="flex flex-wrap justify-center gap-1.5">
              {w.phonics.map((b, i) => (
                <span key={i} style={blockStyle(b.type)} className="rounded-xl px-3 py-1.5 font-word text-2xl font-bold">
                  {b.grapheme}
                </span>
              ))}
            </div>
            <div className="mt-2 font-word text-sm text-[var(--ink-muted)]">{w.ipa}</div>
          </>
        )}

        {step === 'S3' && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {w.phonics.map((b, i) => {
              const blank = i === Math.floor(w.phonics.length / 2)
              return blank ? (
                <span
                  key={i}
                  className="inline-flex min-w-12 items-center justify-center rounded-xl border-2 border-dashed border-[var(--brand)] bg-card px-3 py-1.5 font-word text-2xl font-bold text-[var(--brand)]"
                >
                  ?
                </span>
              ) : (
                <span key={i} style={blockStyle(b.type)} className="rounded-xl px-3 py-1.5 font-word text-2xl font-bold">
                  {b.grapheme}
                </span>
              )
            })}
          </div>
        )}

        {step === 'S5' && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {[...w.text].map((_, i) => (
              <span
                key={i}
                className="inline-flex h-11 w-9 items-center justify-center rounded-xl border-b-2 border-[var(--brand)] bg-card font-word text-xl font-bold text-[var(--ink-muted)]"
              >
                _
              </span>
            ))}
          </div>
        )}

        <div className="mt-3 text-base font-bold text-ink">
          {w.pos ? `${w.pos} ` : ''}
          {w.zh}
        </div>

        <ActionButton
          variant={playing ? 'primary' : 'secondary'}
          size="sm"
          className="mt-4"
          onClick={() => audio.play(`learn:${w.id}`, assetUrl(w.audio), 1)}
        >
          <Icon name="speaker" size={14} />
          {playing ? '播放中…' : '试听读音'}
        </ActionButton>
      </div>
    </div>
  )
}

function DictatePreview({ pack, audio }: { pack: Pack; audio: SharedAudio }) {
  const [reveal, setReveal] = useState(true)

  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[#fffdf8] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold text-ink tabular-nums">纸笔听写卷 · 共 {pack.words.length} 词</span>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[var(--ink-soft)]">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} className="accent-[var(--brand)]" />
          显示英文答案
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {pack.words.map((w, i) => {
          const key = `dict:${w.id}`
          const playing = audio.playing === key
          return (
            <button
              key={w.id}
              type="button"
              onClick={() => audio.play(key, assetUrl(w.audio), 1)}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                playing
                  ? 'border-[var(--brand)] bg-[var(--brand-soft)]/70'
                  : 'border-[var(--line)] bg-[#faf7ef] hover:border-[var(--line-strong)]'
              }`}
            >
              <div className="min-w-0">
                <div className="truncate font-word text-sm font-bold text-ink tabular-nums">
                  {i + 1}. {reveal ? w.text : '________'}
                </div>
                <div className="truncate text-xs text-[var(--ink-soft)]">
                  {w.zh} {w.pos ?? ''}
                </div>
              </div>
              <Icon name="speaker" size={14} className={playing ? 'text-[var(--brand)]' : 'text-[var(--ink-muted)]'} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

function BookAccessDrawer({
  bookId,
  bookName,
  onClose,
  onChanged,
}: {
  bookId: string
  bookName: string
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const accessQ = useBookAccess()
  const act = useAction()

  const groups = groupsQ.data?.items ?? []
  const students = studentsQ.data?.items ?? []
  const accessMap = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const s of accessQ.data?.students ?? []) {
      m.set(s.studentId, new Set(s.bookIds))
    }
    return m
  }, [accessQ.data])

  const applyClass = async (groupId: string, groupName: string, action: 'grant' | 'revoke') => {
    const res = await act.run(() => changeBookAccess({ groupId, bookIds: [bookId], action }))
    if (res) {
      onChanged(action === 'grant' ? `已为「${groupName}」开通《${bookName}》` : `已为「${groupName}」收回《${bookName}》`)
    }
  }

  return (
    <Drawer open onClose={onClose} title={`授权《${bookName}》给班级`}>
      {act.error && (
        <div role="alert" className="mb-3 rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs text-[var(--terra-ink)]">
          {act.error}
        </div>
      )}
      {!groupsQ.data || !accessQ.data ? (
        <LoadingState label="正在加载授权状态…" />
      ) : groups.length === 0 ? (
        <EmptyState icon="students" title="还没有班级" />
      ) : (
        <ul className="divide-y divide-[#f0eadc]">
          {groups.map((g) => {
            const members = students.filter((s) => s.groupIds.includes(g.id))
            const grantedCount = members.filter((s) => accessMap.get(s.id)?.has(bookId)).length
            const allGranted = members.length > 0 && grantedCount === members.length
            return (
              <li key={g.id} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-ink">{g.name}</div>
                  <div className="text-xs text-[var(--ink-soft)] tabular-nums">
                    已开通 {grantedCount} / {members.length} 人
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {allGranted ? (
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      disabled={act.busy}
                      onClick={() => void applyClass(g.id, g.name, 'revoke')}
                    >
                      收回授权
                    </ActionButton>
                  ) : (
                    <ActionButton
                      variant="primary"
                      size="sm"
                      disabled={act.busy || members.length === 0}
                      onClick={() => void applyClass(g.id, g.name, 'grant')}
                    >
                      全班开通
                    </ActionButton>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Drawer>
  )
}
