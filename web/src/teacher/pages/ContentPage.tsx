import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BLOCK_LABEL, blockStyle } from '../../components/Block'
import { assetUrl, type Pack, type Word } from '../../lib/content'
import { booksOf, useContentIndex, usePack, useTeacherBase } from '../data'
import { zhLabel } from '../format'
import { Empty, LoadError, Notice, PageHeader, Panel, Spinner, TButton } from '../ui'
import { AssignDialog } from './AssignDialog'
import { GrantBooksDialog } from './GrantBooksDialog'

/**
 * 教材内容 (decisions.md #66): browse 册 → unit and preview every word (picture, phonics blocks,
 * meaning, audio) and every text (sentences with speaker, English + Chinese, audio).
 */
export function ContentPage() {
  const [params, setParams] = useSearchParams()
  const idxQ = useContentIndex()
  const idx = idxQ.data
  const books = booksOf(idx)
  const unitParam = params.get('unit')
  const unitEntry = idx?.units.find((u) => u.unit.id === unitParam)
  const bookId = params.get('book') ?? unitEntry?.book.id ?? books[0]?.id ?? null
  const bookUnits = (idx?.units ?? []).filter((u) => u.book.id === bookId)
  const unitId = unitEntry && unitEntry.book.id === bookId ? unitEntry.unit.id : (bookUnits[0]?.unit.id ?? null)
  const packQ = usePack(unitId)
  const [assigning, setAssigning] = useState(false)
  const [granting, setGranting] = useState(false)
  const base = useTeacherBase()
  const [flash, setFlash] = useState<string | null>(null)
  const audio = useAudio()

  if (!idx) return idxQ.error ? <LoadError message={idxQ.error} /> : <Spinner />

  return (
    <>
      <PageHeader
        title="教材内容"
        subtitle={`${idx.textbook.name} · 先看看每个单元学什么，再布置给学生`}
        actions={
          <>
            {bookId && (
              <Link to={`${base}/print?book=${encodeURIComponent(bookId)}${unitId ? `&units=${encodeURIComponent(unitId)}` : ''}`} className="btn inline-flex items-center bg-white px-4 !border-2">
                打印词表
              </Link>
            )}
            {bookId && <TButton onClick={() => setGranting(true)}>开通给学生…</TButton>}
            {unitId && (
              <TButton variant="primary" onClick={() => setAssigning(true)}>
                布置给学生…
              </TButton>
            )}
          </>
        }
      />
      {flash && (
        <Notice tone="success" className="mb-4 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <TButton variant="quiet" onClick={() => setFlash(null)}>
            知道了
          </TButton>
        </Notice>
      )}

      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="册">
        {books.map((b) => (
          <button
            key={b.id}
            type="button"
            role="tab"
            aria-selected={b.id === bookId}
            onClick={() => setParams({ book: b.id }, { replace: true })}
            className={`min-h-11 rounded-xl border-2 px-4 font-display ${b.id === bookId ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft hover:border-ink/40'}`}
          >
            {b.name}
          </button>
        ))}
      </div>
      <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="单元">
        {bookUnits.map((u) => (
          <button
            key={u.unit.id}
            type="button"
            role="tab"
            aria-selected={u.unit.id === unitId}
            onClick={() => setParams({ book: u.book.id, unit: u.unit.id }, { replace: true })}
            className={`min-h-11 rounded-xl border-2 px-3 text-sm ${u.unit.id === unitId ? 'border-ink bg-sky/30 font-display' : 'border-ink/15 bg-white text-ink-soft hover:border-ink/40'}`}
          >
            {u.unit.title}
            <span className="ml-1.5 text-xs opacity-70">{u.wordCount} 词</span>
          </button>
        ))}
      </div>

      {!unitId ? (
        <Empty>这一册还没有单元。</Empty>
      ) : packQ.error && !packQ.data ? (
        <LoadError message={`单元内容加载失败：${packQ.error}`} />
      ) : !packQ.data || packQ.data.unit.id !== unitId ? (
        <Spinner />
      ) : (
        <PackPreview pack={packQ.data} audio={audio} />
      )}

      {granting && bookId && (
        <GrantBooksDialog
          bookId={bookId}
          onClose={() => setGranting(false)}
          onDone={(msg) => {
            setGranting(false)
            setFlash(msg)
          }}
        />
      )}
      {assigning && unitId && (
        <AssignDialog
          initialUnitId={unitId}
          onClose={() => setAssigning(false)}
          onDone={(msg) => {
            setAssigning(false)
            setFlash(msg)
          }}
        />
      )}
    </>
  )
}

/** One shared <audio> element: clicking another ▶ stops the previous one. */
function useAudio() {
  const ref = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  useEffect(() => () => ref.current?.pause(), [])
  const toggle = (key: string, path: string) => {
    ref.current ??= new Audio()
    const el = ref.current
    if (playing === key) {
      el.pause()
      setPlaying(null)
      return
    }
    el.onended = el.onerror = () => setPlaying(null)
    el.src = assetUrl(path)
    setPlaying(key)
    el.play().catch(() => setPlaying(null))
  }
  return { playing, toggle }
}
type AudioCtl = ReturnType<typeof useAudio>

function PlayButton({ audio, id, path, label }: { audio: AudioCtl; id: string; path: string; label: string }) {
  const on = audio.playing === id
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => audio.toggle(id, path)}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-ink bg-sky' : 'border-ink/20 bg-white hover:border-ink'}`}
    >
      <span aria-hidden>{on ? '■' : '▶'}</span>
    </button>
  )
}

function PackPreview({ pack, audio }: { pack: Pack; audio: AudioCtl }) {
  return (
    <div className="flex flex-col gap-6">
      <Panel title={`单词（${pack.words.length}）`}>
        <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {pack.words.map((w) => (
            <WordCard key={w.id} word={w} audio={audio} />
          ))}
        </ul>
        <p className="border-t-2 border-ink/10 px-5 py-3 text-xs text-ink-soft">拼读块的颜色和学生端一致：辅音、元音、元音组合、r 控制元音、不发音字母、特殊读音各用一种颜色。</p>
      </Panel>
      <Panel title={`课文（${pack.texts.length}）`}>
        {pack.texts.length === 0 ? (
          <Empty>这个单元没有课文。</Empty>
        ) : (
          <div className="grid gap-4 p-4 lg:grid-cols-2">
            {pack.texts.map((t) => (
              <div key={t.id} className="rounded-2xl border-2 border-ink/10">
                <div className="border-b-2 border-ink/10 px-4 py-2 font-display">
                  {t.title} <span className="text-xs text-ink-soft">{t.kind === 'dialogue' ? '对话' : '短文'}</span>
                </div>
                <ul>
                  {t.sentences.map((s) => (
                    <li key={s.id} className="flex items-start gap-3 border-b border-ink/5 px-4 py-2.5 last:border-0">
                      <PlayButton audio={audio} id={s.id} path={s.audio} label={`播放：${s.text}`} />
                      <div className="min-w-0 flex-1">
                        <div className="font-word text-[15px]">
                          {s.speaker && <span className="mr-1 font-sans text-xs font-semibold text-ink-soft">{s.speaker}:</span>}
                          {s.text}
                          {s.isKeySentence && <span className="ml-2 rounded-full bg-sun/40 px-2 py-0.5 font-sans text-[11px]">重点句</span>}
                        </div>
                        <div className="text-sm text-ink-soft">{s.zh}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}

function WordCard({ word: w, audio }: { word: Word; audio: AudioCtl }) {
  return (
    <li className="flex gap-3 rounded-2xl border-2 border-ink/10 bg-white p-3">
      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-bg">
        {w.image ? <img src={assetUrl(w.image)} alt="" className="h-full w-full object-contain" loading="lazy" /> : <span className="font-word text-2xl text-ink-soft">{w.text[0]}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-word text-xl font-bold">{w.text}</div>
            <div className="text-sm text-ink-soft">
              {w.ipa && <span className="mr-2 font-word">/{w.ipa.replace(/^\/|\/$/g, '')}/</span>}
              {zhLabel(w.zh)}
            </div>
          </div>
          <PlayButton audio={audio} id={w.id} path={w.audio} label={`播放 ${w.text}`} />
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {w.phonics.map((b, i) => (
            <span
              key={i}
              title={BLOCK_LABEL[b.type]}
              className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg border-2 border-[var(--line)] px-1.5 font-word text-base font-bold ${b.type === 'irregular' ? 'irregular-pattern border-dashed' : ''}`}
              style={blockStyle(b.type)}
            >
              {b.grapheme}
            </span>
          ))}
          {(w.isException || w.isSightWord) && <span className="ml-1 self-center text-xs text-ink-soft">{w.isException ? '特别词' : '高频词'}</span>}
        </div>
      </div>
    </li>
  )
}
