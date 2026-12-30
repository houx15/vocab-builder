import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent, ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { stopAudio } from '../lib/audio'
import { savePosition } from '../lib/outbox'
import { useSession } from '../lib/session'
import { hasTextbookPreview } from './available'
import { matchingUnit, type Edition } from './intro'
import { ReturnLink } from '../student/pupilBack'
import { usePageTakes } from './takes'
import { ReadAlong, ReadingCount } from './ReadAlong'
import { readingEdition, taskSentences, useReadingProgress } from './readingProgress'
import {
  loadPreview,
  type PreviewBox, type PreviewUnit,
} from './content'
import { labelRegions, readingTurns, turnDone, turnWords, type ReadingTurn } from './readingTurns'
import { bookSpreads } from './spreads'
import './preview.css'

export function PreviewPage() {
  const { bookId } = useParams()
  const [params] = useSearchParams()
  const unitId = params.get('unit')
  const taskId = params.get('task')
  const returnTo = !taskId && bookId && unitId
    ? `/books/${encodeURIComponent(bookId)}/units/${encodeURIComponent(unitId)}` : '/home'
  const home = useSession((s) => s.home)
  const studentId = useSession((s) => s.student?.id)
  const granted = home?.books.filter((book) => hasTextbookPreview(book.bookId))
  const selected = bookId ?? granted?.find((book) => book.bookId === home?.currentBookId)?.bookId ?? granted?.[0]?.bookId
  const canRead = granted?.some((book) => book.bookId === selected)
  const target = unitId?.startsWith(`${selected}-`) ? home?.units.find((u) => u.unitId === unitId) : undefined
  const books = granted && granted.length > 1 && (
    <nav aria-label="选择教材" className="preview-controls">
      {granted.map((book) => (
        <Link key={book.bookId} to={`/books/${book.bookId}/preview`} className={`btn ${book.bookId === selected ? 'bg-sun' : 'bg-white'}`}
          aria-current={book.bookId === selected ? 'page' : undefined}>{book.bookName}</Link>
      ))}
    </nav>
  )
  if (selected && studentId && canRead && (!unitId || target)) {
    return (
      <PreviewBook
        key={`${studentId}:${selected}:${unitId}:${taskId ?? ''}`}
        bookId={selected}
        target={target}
        taskId={taskId}
        returnTo={returnTo}
        books={books}
      />
    )
  }
  return (
    <main className="preview preview-status">
      <ReturnLink fallback={returnTo}>返回</ReturnLink>
      {!home ? <p role="status">正在加载教材…</p> : !granted?.length ? <p>已开通的书暂时没有点读内容。</p>
        : !canRead ? <p role="alert">这本书的点读预习尚未开通。 <Link to="/preview">查看我的教材</Link></p>
          : <p role="alert">这本书里找不到指定的单元。</p>}
    </main>
  )
}

function PreviewBook({ bookId, target, taskId, returnTo, books }: {
  bookId: string; target?: { unitId: string; unitTitle?: string }; taskId?: string | null; returnTo: string; books: ReactNode
}) {
  const [edition, setEdition] = useState<Edition>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    loadPreview(bookId, controller.signal).then(setEdition, (err: unknown) => {
      if (!controller.signal.aborted) {
        setError(err instanceof Error && err.message === '这本书还没有开通。' ? err.message : '暂时无法加载教材，请重试。')
      }
    })
    return () => controller.abort()
  }, [bookId, retry])

  if (error || !edition) return <main className="preview preview-status">
    {error ? <div role="alert" className="preview-controls">
      {error}
      <button className="btn bg-white" onClick={() => { setError(''); setRetry((n) => n + 1) }}>重试</button>
      <ReturnLink fallback={returnTo}>返回</ReturnLink>
    </div> : <p role="status">正在加载点读内容…</p>}
  </main>
  const intro = target && matchingUnit(edition.book, bookId, target.unitId, target.unitTitle ?? '')
  if (target && !intro) return <main className="preview-status" role="alert">这节课暂无对应的点读内容。<ReturnLink fallback={returnTo}>返回</ReturnLink></main>
  const task = intro && target ? { unit: intro, id: target.unitId, taskId } : undefined
  return <PreviewReader mode="pupil" bookId={bookId} edition={edition} task={task} returnTo={returnTo} books={books} />
}

function boxStyle([x, y, width, height]: PreviewBox): CSSProperties {
  return { left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` }
}

type Passage = { label: boolean; unit: PreviewUnit; sentence: ReadingTurn }
type Card = Passage & { above: boolean }
type Assignment = { unit: PreviewUnit; id: string; taskId?: string | null }

export interface PreviewReaderProps {
  mode?: 'pupil' | 'teacher'
  edition: Edition
  bookId?: string
  task?: Assignment
  /** Unit scope for teacher read-only preview (no progress, no bookmarks, no recording). */
  unit?: PreviewUnit
  returnTo?: string
  books?: ReactNode
}

/**
 * Shared textbook page reader used directly by BOTH pupil (`PreviewPage`) and teacher (`ContentPage`).
 * In `mode="teacher"`, keeps zero session/bookmark/progress/recording/receipt writes and marks only `预览`.
 */
export function PreviewReader({ mode = 'pupil', edition: { book, base }, task, bookId, unit: teacherUnit, returnTo = '/home', books = null }: PreviewReaderProps) {
  const isTeacher = mode === 'teacher'
  const assigned = isTeacher ? teacherUnit : task?.unit
  const readOnly = isTeacher
  const takes = usePageTakes(JSON.stringify([bookId, task?.id, task?.taskId]))
  // Some printed pages contain multiple passages, including neighbouring units on glossary pages.
  const { entries, numbers, sentenceIds, turns } = useMemo(() => {
    const entries = new Map<number, Passage[]>()
    const turns: ReadingTurn[] = []
    for (const unit of assigned ? [assigned] : book.units) {
      // Progress IDs use the same order as the home task. Only the physical pages are sorted.
      const sentences = assigned ? taskSentences(unit) : unit.sections.flatMap(s => s.sentences)
      const labels = new Set(unit.sections.filter(s => s.kind === 'labels').flatMap(s => s.sentences.map(x => x.id)))
      for (const sentence of readingTurns(sentences)) {
        turns.push(sentence)
        if (!entries.has(sentence.pdfPage)) entries.set(sentence.pdfPage, [])
        entries.get(sentence.pdfPage)!.push({ unit, sentence, label: labels.has(sentence.id) })
      }
    }
    for (const page of entries.values()) {
      const labels = page.filter(p => p.label)
      const regions = labelRegions(labels.flatMap(p => p.sentence.boxes))
      for (const { sentence } of labels) sentence.boxes = regions.splice(0, sentence.boxes.length)
    }
    const numbers = Object.keys(book.pages).map(Number).filter(n => !assigned || entries.has(n)).sort((a, b) => a - b)
    return { entries, numbers, turns, sentenceIds: turns.flatMap(t => t.partIds) }
  }, [book, assigned])
  const progress = useReadingProgress(readOnly ? null : (task?.id ?? null), sentenceIds, readOnly ? null : task?.taskId, true, !readOnly && returnTo === '/home')
  const { done, ready, saved } = progress
  const student = useSession(s => (readOnly ? undefined : s.student?.id))
  const bookmark = !readOnly && task && student ? `vb.page.${student}.${task.id}.${task.taskId ?? 'self'}` : null
  const [pickedIndex, setIndex] = useState<number | undefined>(() => {
    if (!bookmark) return
    try {
      const page = localStorage.getItem(bookmark)
      const i = page === null ? -1 : numbers.indexOf(Number(page))
      if (i >= 0) return i
    } catch { /* resume from heard sentences */ }
  })
  const nextUnfinished = numbers.findIndex(n => entries.get(n)?.some(p => !turnDone(p.sentence, done)))
  const focused = pickedIndex ?? (task ? (nextUnfinished < 0 ? numbers.length - 1 : nextUnfinished) : 0)
  const [direction, setDirection] = useState(0)
  const [bookMarks, setBookMarks] = useState(new Map<ReadingTurn, 'voice' | 'manual'>())
  const markFor = (sentence: ReadingTurn) => task ? progress.mark(sentence.partIds[0]) : bookMarks.get(sentence)
  const [card, setCard] = useState<Card>()
  const [contents, setContents] = useState(false)
  const [large, setLarge] = useState(false)
  const [error, setError] = useState('')
  const [failures, setFailures] = useState<Record<string, number>>({})
  const [heard, setHeard] = useState('')
  const pending = useRef<{ turn?: string; partIds?: string[]; timer?: number } | null>(null)
  const [playing, setPlaying] = useState('')
  const [recording, setRecording] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const note = useRef<HTMLDivElement>(null)
  const scan = useRef<HTMLElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const swallowClick = useRef(false)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const host = scan.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      // A two-page A4 spread must be as legible as one page fitted to the same height.
      setWide(width >= 880 && height >= 510 && width / height >= 1.38)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [ready])
  const spreads = useMemo(() => bookSpreads(numbers, wide && !large, !assigned), [numbers, wide, large, assigned])
  const visible = spreads.find(group => group.includes(focused)) ?? [focused]
  const left = visible[0], right = visible[visible.length - 1]
  const unfinished = (i: number) => entries.get(numbers[i])?.find(p => !turnDone(p.sentence, done))
  const index = task && !unfinished(focused) ? (visible.find(i => unfinished(i)) ?? focused) : focused
  const number = numbers[index]
  const page = book.pages[number]
  const passages = entries.get(number) ?? []
  const current = unfinished(index)
  useEffect(() => {
    if (bookmark && ready && numbers[focused] != null) {
      try { localStorage.setItem(bookmark, String(numbers[focused])) } catch { /* optional bookmark */ }
    }
  }, [bookmark, ready, focused, numbers])
  const final = right === numbers.length - 1
  const pageStrip = useRef<HTMLElement>(null)
  useEffect(() => {
    pageStrip.current?.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [left, ready])
  const previous = left - 1
  const following = right + 1
  const double = visible.length === 2
  const awaitingProgress = !!task && !ready
  const close = () => {
    setCard(undefined)
    setContents(false)
    setError('')
    window.clearTimeout(pending.current?.timer)
    pending.current = null
    setPlaying('')
    setHeard('')
    audio.current?.pause()
  }
  const go = (next: number) => {
    if (numbers[next] == null) return
    close()
    setDirection(Math.sign(next - index))
    setIndex(next)
    scan.current?.scrollTo(0, 0)
  }
  function stopClip() {
    window.clearTimeout(pending.current?.timer)
    pending.current = null
    setPlaying('')
    audio.current?.pause()
  }
  function failClip() {
    const turn = pending.current?.turn
    if (turn) setFailures(f => ({ ...f, [turn]: (f[turn] ?? 0) + 1 }))
    stopClip()
    setError('音频暂时无法播放，请重试。')
  }
  function play(file: string, turn?: string, partIds?: string[]) {
    const player = audio.current
    if (!player) return
    stopAudio()
    setError('')
    window.clearTimeout(pending.current?.timer)
    const request = { turn, partIds, timer: window.setTimeout(() => { if (pending.current === request) failClip() }, 8000) }
    pending.current = request
    // A word or phrase is a separate replay. It cannot unlock, reset or finish a turn.
    if (turn) setHeard('')
    setPlaying(file)
    player.src = base + file
    void player.play().catch(() => {
      if (pending.current !== request) return
      failClip()
    })
  }
  // In the whole-book viewer the unit follows the selected bubble. The
  // server unions these sparse indices with the regular self-study cursor.
  function bookTurn(passage: Passage) {
    if (!student || task || !bookId) return
    const unitId = bookId + '-' + passage.unit.id
    const meta = useSession.getState().home?.units.find(u => u.unitId === unitId)
    if (!meta || matchingUnit(book, bookId, unitId, meta.unitTitle ?? '') !== passage.unit) return
    const lines = taskSentences(passage.unit)
    const read = lines.flatMap((line,i) => passage.sentence.partIds.includes(line.id) ? [i] : [])
    if (!read.length) return
    return { unitId, total: readingTurns(lines).length, reading: { ...readingEdition(lines.map(line => line.id)), read } }
  }
  function saveBookTurn(passage: Passage, attempt?: { voiceMs?: number; selfReported?: boolean }) {
    const turn = bookTurn(passage)
    if (!turn || !student) return
    void savePosition(student, turn.unitId, {
      clientTs: new Date().toISOString(), timeSpentDeltaMs: 0, completed: false,
      position: { reading: { ...turn.reading,
        voiced: attempt?.voiceMs ? [turn.reading.read[0]] : [],
        marked: attempt?.selfReported ? [turn.reading.read[0]] : [] } },
      playedTurn: { id: passage.sentence.partIds[0], total: turn.total, ...attempt },
    })
  }
  function read(passage: Passage, y: number) {
    if (!readOnly && !task) document.dispatchEvent(new CustomEvent('study-unit', { detail: bookTurn(passage)?.unitId }))
    setContents(false)
    setIndex(numbers.indexOf(passage.sentence.pdfPage))
    setCard({ ...passage, above: y > window.innerHeight / 2 })
    play(passage.sentence.audio, passage.sentence.id, passage.sentence.partIds)
  }
  const readCurrent = () => {
    if (!current) return
    const box = scan.current?.querySelector<HTMLButtonElement>('[data-current="true"]')
    if (large) box?.scrollIntoView({ block: 'center', inline: 'center' })
    read(current, box?.getBoundingClientRect().top ?? 0)
  }
  useEffect(() => {
    const player = audio.current
    return () => { window.clearTimeout(pending.current?.timer); player?.pause() }
  }, [awaitingProgress])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        go(e.key === 'ArrowLeft' ? previous : following)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  function begin(e: PointerEvent<HTMLElement>) {
    swallowClick.current = false
    if (large || !e.isPrimary || e.button !== 0) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
  }
  function move(e: PointerEvent<HTMLElement>) {
    const d = drag.current, el = sheet.current
    if (d?.id !== e.pointerId || !el) return
    const dx = e.clientX - d.x
    if (!d.moved) {
      if (Math.abs(dx) < 9 || Math.abs(dx) <= Math.abs(e.clientY - d.y)) return
      d.moved = true
      e.currentTarget.setPointerCapture(d.id)
      close()
    }
    const next = dx === 0 ? undefined : book.pages[numbers[dx < 0 ? following : previous]]
    const fraction = Math.min(.97, Math.abs(dx) / el.offsetWidth)
    el.style.setProperty('--fold', (next ? 68 : 7) * fraction * Math.sign(dx) + 'deg')
    el.style.setProperty('--slide', (next ? 25 : 3) * fraction * Math.sign(dx) + '%')
    el.style.setProperty('--shade', String(fraction * .42))
    el.style.setProperty('--under', next ? `url("${base + next.image}")` : 'none')
    el.dataset.pull = dx < 0 ? 'left' : 'right'
  }
  function finish(e: PointerEvent<HTMLElement>) {
    const d = drag.current, el = sheet.current
    if (d?.id !== e.pointerId || !el) return
    drag.current = null
    if (!d.moved) return
    swallowClick.current = true
    delete el.dataset.pull
    el.style.removeProperty('--under')
    const dx = e.clientX - d.x
    if (e.type === 'pointerup' && Math.abs(dx) >= Math.min(64, el.offsetWidth * .15)) go(dx < 0 ? following : previous)
  }

  if (!page) return <main className="preview-status" role="alert">这本书暂时没有可读页。 <ReturnLink fallback={returnTo}>返回</ReturnLink></main>
  if (awaitingProgress) return <main className="preview preview-status">
    {progress.error ? <p role="alert">{progress.error} <button className="btn" onClick={progress.retry}>重试</button></p>
      : <p role="status">正在加载点读进度…</p>}
  </main>
  const title = task?.unit.title ?? teacherUnit?.title ?? book.book.title
  const pageLabel = (n: number) => book.pages[n].printedPage != null ? `第 ${book.pages[n].printedPage} 页` : `书页 ${n}`
  const label = double ? visible.map(i => book.pages[numbers[i]].printedPage ?? numbers[i]).join(' – ') : pageLabel(number)
  const group = card?.unit.sections.find(section => section.kind === 'dialogue' &&
    section.sentences.some(s => s.id === card.sentence.id))
  const row = card && entries.get(card.sentence.pdfPage)
  const next = row && card && row[row.findIndex(item => item.sentence === card.sentence) + 1]
  const nextLine = next && next.unit === card?.unit && group?.sentences.some(s => s.id === next.sentence.id) ? next : null
  const heardTurn = card && heard === card.sentence.id
  const words = card && (heardTurn || readOnly) ? turnWords(card.unit, card.sentence) : []
  const finished = !readOnly && task && nextUnfinished < 0 && saved
  const Root = readOnly ? 'div' : 'main'
  return (
    <Root className={`preview preview-reader${readOnly ? ' preview-embedded' : ''}`} aria-label="点读预习" data-component="preview-reader" data-mode={readOnly ? 'teacher' : task?.taskId ? 'task' : task ? 'self' : 'book'}
      onClickCapture={e => {
        if ((card || contents) && !(e.target as Element).closest('.preview-card, .preview-contents, button, a')) close()
      }}>
      <audio ref={audio} preload="none"
        onPlaying={() => {
          window.clearTimeout(pending.current?.timer)
          const turn = pending.current?.turn
          const partIds = pending.current?.partIds
          if (turn) {
            setHeard(turn)
            if (!readOnly && !task && card) saveBookTurn(card)
            if (!readOnly && task && partIds?.length) {
              const turn = turns.find(t => t.id === partIds[0])
              progress.markDone(partIds, false, {
                total: turns.length, page: turn ? (book.pages[turn.pdfPage]?.printedPage || turn.pdfPage || undefined) : undefined,
              })
            }
          }
        }}
        onError={e => {
          if (!pending.current || !e.currentTarget.error) return
          failClip()
        }}
        onEnded={e => {
          if (!e.currentTarget.ended || e.currentTarget.error) return
          const turn = pending.current?.turn
          pending.current = null
          setPlaying('')
          if (turn) {
            note.current?.scrollTo(0, 0)
            setHeard(turn)
          }
        }} />
      <header className="preview-bar">
        {!readOnly && <ReturnLink fallback={returnTo} aria-label="返回"><Icon name="arrow-left" size={21} /></ReturnLink>}
        {!readOnly && !task && <button aria-expanded={contents} onClick={() => { close(); setContents(!contents) }}><Icon name="book" size={19} />目录</button>}
        <h1>{title}</h1>
        {readOnly && <span className="rounded-full bg-[#f0ece0] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--ink-muted)]">预览</span>}
        {!readOnly && task && <small className="preview-count" aria-label="单元点读进度"><ReadingCount
          heard={turns.filter(t => turnDone(t, done)).length} total={turns.length} silent={!!progress.silent.size} marks={turns.map(markFor)} /></small>}
        <button onClick={() => { close(); setIndex(index); setLarge(!large); scan.current?.scrollTo(0, 0) }}><Icon name="search" size={18} />{large ? '整页' : '放大'}</button>
      </header>
      <section className="preview-scan" ref={scan} aria-label="教材原页" data-page={number} data-index={index}
        data-count={numbers.length} data-large={large} data-double={double}
        onPointerDown={begin} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
        onClickCapture={e => {
          if (swallowClick.current && e.detail) { swallowClick.current = false; e.stopPropagation() }
        }}>
        <div className="preview-spread" key={numbers[left]} ref={sheet} data-direction={direction}>
          {visible.map(i => {
            const n = numbers[i], leaf = book.pages[n]
            return <div key={n} className="preview-sheet" data-direction={direction}
              style={{ aspectRatio: `${leaf.width} / ${leaf.height}`, '--ratio': leaf.width / leaf.height } as CSSProperties}>
              <div className="preview-page" data-page={n}
                onClick={() => { if (!task) setIndex(i) }}>
                <img src={base + leaf.image} draggable={false} alt={`教材${pageLabel(n)}`} width={leaf.width} height={leaf.height}
                  onError={() => setError('教材页加载失败，请重新翻到这一页。')} />
                {entries.get(n)?.map(passage => {
                  const { sentence } = passage
                  const completed = turnDone(sentence, done)
                  const mark = !readOnly && markFor(sentence)
                  return sentence.boxes.map((box, i) => (
                    <button type="button" key={sentence.id + ':' + i} style={boxStyle(box)}
                      className="preview-hotspot" data-label={passage.label} data-sentence-id={sentence.id}
                      data-current={!!task && current === passage && i === 0}
                      data-guided={!!task && current === passage}
                      data-first={i === 0} data-done={completed} data-active={card?.sentence === sentence}
                      aria-label={`原页朗读 ${sentence.text}`} tabIndex={i === 0 ? 0 : -1}
                      onClick={e => read(passage, e.clientY || e.currentTarget.getBoundingClientRect().top)}>
                      {i === 0 && mark && <span className="read-mark" aria-hidden><Icon name={mark === 'voice' ? 'mic' : 'check-circle'} size={14} /></span>}
                    </button>
                  ))
                })}
              </div>
            </div>
          })}
        </div>
      </section>
      <footer className="preview-footer">
        {task && <nav ref={pageStrip} className="preview-pages" aria-label="单元页码">
          {numbers.map((n, i) => {
            const missing = !!unfinished(i)
            return <button key={n} aria-current={visible.includes(i) ? 'page' : undefined}
              aria-label={pageLabel(n) + (missing ? '，未听完' : '，已听完')}
              data-unheard={missing} onClick={() => go(i)}>{book.pages[n].printedPage ?? n}</button>
          })}
        </nav>}
        <div className="preview-bar">
          <button aria-label="上一页" disabled={previous < 0} onClick={() => go(previous)}>
            {previous < 0 ? '首页' : <Icon name="arrow-left" />}
          </button>
          <span aria-live="polite">{label}</span>
          {task && (finished ? (
            <ReturnLink className="preview-learn" fallback={returnTo}><Icon name="check" size={18} />已读完，返回</ReturnLink>
          ) : final && nextUnfinished >= 0 && nextUnfinished < left ? (
            <button className="preview-guide" onClick={() => go(nextUnfinished)}>去首个未听页</button>
          ) : current ? (
            <button className="preview-guide" data-testid="read-current" onClick={readCurrent}>
              <Icon name="play" size={16} />听这句
            </button>
          ) : nextUnfinished >= 0 ? (
            <button className="preview-guide" onClick={() => go(nextUnfinished)}>去未听页</button>
          ) : <small role="status">{progress.error ? '' : '正在保存…'}</small>)}
          <button aria-label="下一页" disabled={final} onClick={() => go(following)}>
            {final ? '末页' : <Icon name="arrow-right" />}
          </button>
        </div>
      </footer>
      {!task && contents && (
        <aside className="preview-contents" aria-label="教材目录">
          {books}
          <nav aria-label="目录">
            {book.units.map(u => (
              <button key={u.id} data-testid={`unit-${u.id}`}
                aria-current={passages.some(p => p.unit === u) ? 'page' : undefined}
                onClick={() => go(numbers.findIndex(n => entries.get(n)?.some(p => p.unit === u)))}>{u.title}</button>
            ))}
          </nav>
        </aside>
      )}
      {card && (
        <div className="preview-card" ref={note} data-opposite={double ? (card.sentence.pdfPage === numbers[left] ? "right" : "left") : undefined} key={card.sentence.id} data-above={card.above} data-large={large}>
          <button className="preview-close" aria-label="关闭卡片" onClick={close}>×</button>
          {!readOnly && !heardTurn && failures[card.sentence.id] > 0 && <>
            <button className="btn" onClick={() => play(card.sentence.audio, card.sentence.id, card.sentence.partIds)}>重试</button>
            {failures[card.sentence.id] >= 2 && <button className="btn" onClick={() => {
              progress.markDone(card.sentence.partIds, true)
              close()
            }}>无声读完</button>}
          </>}
          {!readOnly && heardTurn && !playing && <ReadAlong id={card.sentence.id} takes={takes}
            onNext={nextLine ? () => {
              const el = scan.current?.querySelector<HTMLElement>(`[data-sentence-id="${CSS.escape(nextLine.sentence.id)}"]`)
              if (large) el?.scrollIntoView({ block: 'center', inline: 'center' })
              read(nextLine, el?.getBoundingClientRect().top ?? 0)
            } : undefined}
            mark={markFor(card.sentence)} text={card.sentence.text} key={heard} onBeforeRecord={stopClip}
            onRecording={setRecording} onDone={ms => {
              if (markFor(card.sentence) === 'voice') return
              if (task) progress.aloud(card.sentence.partIds[0], turns.length, ms)
              else {
                setBookMarks(old => new Map(old).set(card.sentence, ms ? 'voice' : 'manual'))
                saveBookTurn(card, ms ? { voiceMs: ms } : { selfReported: true })
              }
            }} />}
          <section aria-label="句子解析" inert={recording}>
            <button className="preview-sentence" lang="en" onClick={() => play(card.sentence.audio, card.sentence.id, card.sentence.partIds)}>
              <Icon name="play" size={17} /> {card.sentence.text}
            </button>
            <p>{card.sentence.zh}</p>
            {card.sentence.sourceNoteZh && <small>{card.sentence.sourceNoteZh}</small>}
            {words.length > 0 && (
              <div className="preview-chips" role="group" aria-label="重点单词">
                {words.map(w => (
                  <button key={w.id} className="btn" data-word-id={w.id} data-playing={playing === w.audio}
                    aria-label={`听单词 ${w.text}`} onClick={() => play(w.audio)}>
                    <Icon name="play" size={14} /><span lang="en">{w.text}</span> <small>{w.zh}</small>
                  </button>
                ))}
              </div>
            )}
            {(heardTurn || readOnly) && card.sentence.semanticChunks.length > 0 && (
              <div className="preview-chips" aria-label="语块解析">
                {card.sentence.semanticChunks.map((chunk, i) => (
                  <button key={i} className="btn" data-playing={playing === chunk.audio} onClick={() => play(chunk.audio)}>
                    <span lang="en">{chunk.en}</span> <small>{chunk.zh}</small>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      {error && <p className="preview-error" role="alert">{error}</p>}
      {progress.error && <p className="preview-error" role="alert">{progress.error} <button onClick={progress.retry}>重试</button></p>}
    </Root>
  )
}
