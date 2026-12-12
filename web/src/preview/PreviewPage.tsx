import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { stopAudio } from '../lib/audio'
import { useSession } from '../lib/session'
import { hasTextbookPreview } from './available'
import { matchingUnit, previewStatus, savePreview, sectionKey, type Edition } from './intro'
import { StudentShell } from '../student/StudentShell'
import {
  loadPreview,
  type Preview, type PreviewBox, type PreviewSection, type PreviewSentence, type PreviewUnit, type PreviewWord,
} from './content'
import './preview.css'

export function PreviewPage() {
  const { bookId } = useParams()
  const [params] = useSearchParams()
  const unitId = params.get('unit')
  const home = useSession((s) => s.home)
  const studentId = useSession((s) => s.student?.id)
  const granted = home?.books.filter((book) => hasTextbookPreview(book.bookId))
  const selected = bookId ?? granted?.find((book) => book.bookId === home?.currentBookId)?.bookId ?? granted?.[0]?.bookId
  const canRead = granted?.some((book) => book.bookId === selected)
  const target = unitId?.startsWith(`${selected}-`) ? home?.units.find((u) => u.unitId === unitId) : undefined
  return (
    <StudentShell>
      <main className="dashboard preview">
        <header className="page-top"><h1>点读预习</h1></header>
        {!home && <p role="status">正在加载教材…</p>}
        {home && !granted?.length && <p>已开通的书暂时没有点读内容。</p>}
        {granted && granted.length > 1 && (
          <nav aria-label="选择教材" className="preview-controls">
            {granted.map((book) => (
              <Link key={book.bookId} to={`/books/${book.bookId}/preview`} className={`btn ${book.bookId === selected ? 'bg-sun' : 'bg-white'}`}
                aria-current={book.bookId === selected ? 'page' : undefined}>{book.bookName}</Link>
            ))}
          </nav>
        )}
        {home && selected && !canRead && (
          <p role="alert">这本书的点读预习尚未开通。 <Link to="/preview">查看我的教材</Link></p>
        )}
        {selected && studentId && canRead && (
          unitId && !target
            ? <p role="alert">这本书里找不到指定的单元。 <Link to="/home">回到学习首页</Link></p>
            : <PreviewBook key={`${studentId}:${selected}:${unitId}`} bookId={selected} studentId={studentId} target={target} />
        )}
      </main>
    </StudentShell>
  )
}

function PreviewBook({ bookId, studentId, target }: {
  bookId: string; studentId: string; target?: { unitId: string; unitTitle?: string }
}) {
  const navigate = useNavigate()
  const [edition, setEdition] = useState<Edition>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [pickedIndex, setUnitIndex] = useState<number>()
  const [sectionIndex, setSectionIndex] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    loadPreview(bookId, controller.signal).then(setEdition, (err: unknown) => {
      if (!controller.signal.aborted) {
        setError(err instanceof Error && err.message === '这本书还没有开通。' ? err.message : '暂时无法加载教材，请重试。')
      }
    })
    return () => controller.abort()
  }, [bookId, retry])

  const start = target ? `/unit/${target.unitId}` : null
  if (error) return <div role="alert" className="preview-controls">{error}
    <button className="btn bg-white" onClick={() => { setError(''); setRetry((n) => n + 1) }}>重试</button>
    {start && <Link className="btn preview-learn" to={start}>直接学单词</Link>}
  </div>
  if (!edition) return <p role="status">正在加载点读内容…</p>
  const intro = target && matchingUnit(edition.book, bookId, target.unitId, target.unitTitle ?? '')
  if (start && !intro) return <div className="preview-controls" role="alert">这节课暂无对应的点读内容。<Link className="btn preview-learn" to={start}>直接学单词</Link></div>
  const unitIndex = pickedIndex ?? (intro ? edition.book.units.indexOf(intro) : 0)
  const unit = edition.book.units[unitIndex]
  const section = unit.sections[sectionIndex]
  const progressKey = sectionKey(studentId, bookId, edition, unit, section)
  const guided = start && intro === unit && sectionIndex === 0 ? start : null

  return (
    <>
      <h2 className="preview-book-title">{edition.book.book.title}</h2>
      {guided && (
        <div className="preview-intro">
          <p>点句子听一听，再自己读一遍。读完就去学单词！</p>
          <Link className="preview-skip" replace to={guided} onClick={() => savePreview(progressKey, 'skipped')}>
            {previewStatus(progressKey) === 'done' ? '去学单词' : '跳过预习，直接学习'}
          </Link>
        </div>
      )}
      <div className="preview-controls">
        <label>单元
          <select value={unitIndex} onChange={(e) => { setUnitIndex(Number(e.target.value)); setSectionIndex(0) }}>
            {edition.book.units.map((item, index) => <option key={item.id} value={index}>{item.title}</option>)}
          </select>
        </label>
        <label>课文
          <select value={sectionIndex} onChange={(e) => setSectionIndex(Number(e.target.value))}>
            {unit.sections.map((item, index) => <option key={item.id} value={index}>{item.title}</option>)}
          </select>
        </label>
      </div>
      <ReadingSection key={progressKey} unit={unit} section={section} edition={edition} progressKey={progressKey}
        onDone={guided ? () => navigate(guided, { replace: true }) : undefined} />
    </>
  )
}

function boxStyle([x, y, width, height]: PreviewBox): CSSProperties {
  return { left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` }
}

function ScanPage({ pages, section, selected, wordById, playSentence, openWord, base }: {
  pages: Preview['pages']; section: PreviewSection; selected: string; wordById: Map<string, PreviewWord>;
  playSentence: (sentence: PreviewSentence) => void; openWord: (id: string) => void; base: string;
}) {
  const pageNumbers = [...new Set(section.sentences.map((sentence) => sentence.pdfPage))]
  const [number, setNumber] = useState(pageNumbers[0])
  const page = pages[String(number)]
  if (!page) return null
  return (
    <section className="dashboard-section preview-scan" aria-label="教材原页">
      <div className="preview-controls">
        <h3>教材原页</h3>
        <label>页码
          <select value={number} onChange={(e) => setNumber(Number(e.target.value))}>
            {pageNumbers.map((n) => <option key={n} value={n}>{pages[String(n)]?.printedPage ?? n}</option>)}
          </select>
        </label>
      </div>
      <div className="preview-page" style={{ aspectRatio: `${page.width} / ${page.height}` }}>
        <img src={base + page.image} alt={`教材第 ${page.printedPage ?? number} 页`} width={page.width} height={page.height} />
        {section.sentences.filter((sentence) => sentence.pdfPage === number).map((sentence) => (
          <div key={sentence.id}>
            {sentence.boxes.map((box, i) => (
              <button type="button" key={i} style={boxStyle(box)}
                className={`preview-hotspot ${sentence.isKeySentence ? 'preview-key-box' : ''}`}
                data-active={sentence.id === selected}
                aria-label={`原页朗读 ${sentence.text}`} tabIndex={i === 0 ? 0 : -1}
                onClick={() => playSentence(sentence)} />
            ))}
            {sentence.targets.flatMap((target) => target.boxes.map((box, i) => (
              <button type="button" key={`${target.start}-${i}`} style={boxStyle(box)}
                className="preview-hotspot preview-word-box" tabIndex={-1}
                aria-label={`原页单词 ${wordById.get(target.wordId)?.text ?? ''}`}
                onClick={() => openWord(target.wordId)} />
            )))}
          </div>
        ))}
      </div>
    </section>
  )
}

function TranscriptLine({ sentence, active, playSentence, openWord, play }: {
  sentence: PreviewSentence; active: boolean; playSentence: (sentence: PreviewSentence) => void
  openWord: (id: string) => void; play: (file: string) => void
}) {
  const tokens = [...sentence.text.matchAll(/[A-Za-z0-9]+(?:['’][A-Za-z]+)*/gu)]
  let cursor = 0
  const pieces: ReactNode[] = []
  const textButton = (text: string, key: number) => (
    <button type="button" key={key} tabIndex={-1} className="preview-text-hit" onClick={() => playSentence(sentence)}>{text}</button>
  )
  for (const target of sentence.targets) {
    const first = tokens[target.start]
    const last = tokens[target.end - 1]
    if (!first || !last || first.index < cursor) continue
    const end = last.index + last[0].length
    if (first.index > cursor) pieces.push(textButton(sentence.text.slice(cursor, first.index), cursor))
    pieces.push(
      <button key={first.index} type="button" className="preview-word-hit" onClick={() => openWord(target.wordId)}>
        {sentence.text.slice(first.index, end)}
      </button>,
    )
    cursor = end
  }
  if (cursor < sentence.text.length) pieces.push(textButton(sentence.text.slice(cursor), cursor))
  return (
    <article className="preview-line" data-active={active} data-key={!!sentence.isKeySentence}>
      {sentence.speaker && <span className="preview-muted">{sentence.speaker}</span>}
      <div className="preview-line-text">
        <button type="button" className="btn bg-white preview-play" aria-label={`朗读 ${sentence.text}`} onClick={() => playSentence(sentence)}>
          <Icon name="play" size={21} />
        </button>
        <p lang="en">{pieces}</p>
      </div>
      <p className="preview-muted">{sentence.zh}</p>
      {sentence.sourceNoteZh && <p className="preview-muted">{sentence.sourceNoteZh}</p>}
      {!!sentence.semanticChunks.length && (
        <div className="preview-chips">
          {sentence.semanticChunks.map((chunk, i) => (
            <button type="button" className="btn bg-white" key={i} onClick={() => play(chunk.audio)}>
              <span lang="en">{chunk.en}</span> <small>{chunk.zh}</small>
            </button>
          ))}
        </div>
      )}
    </article>
  )
}

function WordCard({ word, base, play }: { word: PreviewWord; base: string; play: (file: string) => void }) {
  return (
    <section className="preview-word-card" aria-label="单词卡">
      {word.image && <img src={base + word.image} alt={word.zh} />}
      <div>
        <h3 lang="en">{word.text}</h3>
        <p>{word.ipa} · {word.pos} {word.zh}</p>
        <button type="button" className="btn bg-white" onClick={() => play(word.audio)}>听单词</button>
        <div className="preview-chips" aria-label="拼读分段">
          {word.readingChunks.map((chunk, i) => (
            <button type="button" className="btn bg-white" key={i} disabled={!chunk.audio}
              onClick={() => chunk.audio && play(chunk.audio)}><span lang="en">{chunk.text}</span> <small>{chunk.ipa}</small></button>
          ))}
        </div>
        {!!word.wordParts.length && (
          <div className="preview-chips" aria-label="词块含义">
            {word.wordParts.map((part, i) => (
              <div key={i} className="preview-part">
                {part.image && <img src={base + part.image} alt="" loading="lazy" />}
                <button type="button" className="btn bg-white" disabled={!part.audio}
                  onClick={() => part.audio && play(part.audio)}><span lang="en">{part.text}</span> <small>{part.zh}</small></button>
              </div>
            ))}
          </div>
        )}
        {word.grammar && <p className="preview-grammar">{word.grammar.noteZh} <span lang="en">{word.grammar.example}</span></p>}
        {!!word.formPronunciations?.length && (
          <div className="preview-chips" aria-label="词形发音">
            {word.formPronunciations.map((form) => (
              <button type="button" className="btn bg-white" key={form.text} onClick={() => play(form.audio)}>
                <span lang="en">{form.text}</span> <small>{form.labelZh} /{form.textbookIpa}/</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

function ReadingSection({ unit, section, edition: { base, book }, progressKey, onDone }: {
  unit: PreviewUnit; section: PreviewSection; edition: Edition; progressKey: string; onDone?: () => void
}) {
  const [selected, setSelected] = useState('')
  const [word, setWord] = useState<PreviewWord>()
  const [audioError, setAudioError] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const player = audio.current
    return () => player?.pause()
  }, [])
  const wordById = new Map(unit.words.map((item) => [item.id, item]))
  const play = (file: string, sentenceId = '') => {
    if (!audio.current) return
    stopAudio()
    setSelected(sentenceId)
    setAudioError(false)
    const player = audio.current
    player.src = base + file
    void player.play().catch((err: unknown) => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setAudioError(true)
    })
  }
  const playSentence = (sentence: PreviewSentence) => play(sentence.audio, sentence.id)
  const openWord = (id: string) => {
    const item = wordById.get(id)
    if (!item) return
    setWord(item)
    play(item.audio)
    if (window.matchMedia('(max-width: 790px)').matches) {
      window.requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest' }))
    }
  }
  const seconds = Math.max(20, Math.min(90, Math.ceil(section.sentences.reduce((sum, sentence) =>
    sum + sentence.text.trim().split(/\s+/).length, 0))))
  return (
    <>
      <audio ref={audio} preload="none" onError={() => setAudioError(true)} onEnded={() => setSelected('')} />
      {audioError && <p role="alert">音频暂时无法播放，点一下重试。</p>}
      <div className="preview-grid">
        <section className="dashboard-section" aria-label="点读课文">
          <h3>{section.title}</h3>
          {section.sentences.map((sentence) => (
            <TranscriptLine key={sentence.id} sentence={sentence} active={sentence.id === selected} playSentence={playSentence}
              openWord={openWord} play={play} />
          ))}
        </section>
        <div className="preview-side">
          {!!unit.words.length && (
            <section className="dashboard-section">
              <h3>单元词卡</h3>
              <label className="preview-word-picker">单词
                <select value={word?.id ?? ''} onChange={(e) => openWord(e.target.value)}>
                  <option value="" disabled>选择单词</option>
                  {unit.words.map((item) => <option key={item.id} value={item.id}>{item.text} · {item.zh}</option>)}
                </select>
              </label>
              {word && <div ref={card}><WordCard word={word} base={base} play={play} /></div>}
            </section>
          )}
          <ScanPage pages={book.pages} section={section} selected={selected} wordById={wordById}
            playSentence={playSentence} openWord={openWord} base={base} />
        </div>
      </div>
      <ReadTimer seconds={seconds} progressKey={progressKey} onDone={onDone} pause={() => { audio.current?.pause(); setSelected('') }} />
    </>
  )
}

function ReadTimer({ seconds, progressKey, pause, onDone }: { seconds: number; progressKey: string; pause: () => void; onDone?: () => void }) {
  const [finished, setFinished] = useState(() => previewStatus(progressKey) === 'done')
  const [deadline, setDeadline] = useState<number>()
  const [remaining, setRemaining] = useState(seconds)
  useEffect(() => {
    if (deadline === undefined || finished) return
    const tick = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [deadline, finished])
  return (
    <section className="dashboard-section preview-timer" data-guided={!!onDone} aria-label="自己读一遍">
      <div>
        <h3>自己读一遍</h3>
        {finished
          ? <p role="status">已完成这段预习</p>
          : <p>{deadline === undefined ? `给自己 ${seconds} 秒，试着读出课文。` : remaining > 0 ? `剩余 ${remaining} 秒` : '时间到，读完后可以完成预习。'}</p>}
      </div>
      {deadline === undefined || finished ? (
        <button type="button" className="btn bg-sun" onClick={() => {
          pause()
          setFinished(false)
          setRemaining(seconds)
          setDeadline(Date.now() + seconds * 1000)
        }}>{finished ? '再读一次' : '开始自己读'}</button>
      ) : (
        <button type="button" className="btn bg-sun" disabled={remaining > 0} onClick={() => {
          savePreview(progressKey, 'done')
          setFinished(true)
          onDone?.()
        }}>完成预习</button>
      )}
    </section>
  )
}
