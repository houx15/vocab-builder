import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { Button, StarBurst } from '../components/ui'
import { play, preload, sfx, sleep, stopAudio, unlockAudio } from '../lib/audio'
import { fakeComment, fakeGrade, loadDemoDictation, loadDemoState, PACE_GAP_MS, PACE_LABEL, saveDemoState, scoreOf, type DemoDictation, type DemoState, type DictationWord, type GradedItem, type Pace } from './mock'
import { MAX_PHOTOS, preparePhoto, type PreparedPhoto } from './photo'
import { DictationPlayer, type PlayerSnapshot } from './player'
import { MarkedPhoto } from './MarkedPhoto'
import { drawMockPhoto } from './marks'
import { SheetGrid } from './SheetGrid'
import { Waveform } from './Waveform'
import './dictation.css'

/**
 * 听写, student side (docs/dictation-design.md §4). Layout round: runs on mock data from ./mock
 * with real word audio; photos stay on the device and grading is faked.
 */
export function DictationPage() {
  const nav = useNavigate()
  const [d, setD] = useState<DemoDictation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [st, setSt] = useState<DemoState>(loadDemoState)
  const update = useCallback((patch: Partial<DemoState>) => setSt((s) => { const n = { ...s, ...patch }; saveDemoState(n); return n }), [])

  useEffect(() => {
    let alive = true
    loadDemoDictation().then((x) => alive && setD(x), (e) => alive && setError(e instanceof Error ? e.message : '加载失败'))
    return () => { alive = false; stopAudio() }
  }, [])

  const close = () => { stopAudio(); nav('/home') }
  const total = d?.words.length ?? 0
  const progress = st.stage === 'listen' ? st.pos / Math.max(1, total) : st.stage === 'start' ? 0 : 1

  return (
    <div className="paper flex min-h-dvh flex-col">
      <header className="lesson-top">
        <div className="lesson-toolbar">
          <button type="button" className="btn bg-white px-3" aria-label="离开听写" onClick={close}><Icon name="home" size={22} /></button>
          <span className="lesson-part font-display">听写</span>
          <div className="lesson-track flex-1" aria-hidden="true"><div style={{ width: `${progress * 100}%` }} /></div>
          <span className="font-display text-ink-soft whitespace-nowrap">{d?.title ?? ''}</span>
        </div>
      </header>
      <main className="dictation-main">
        {error && <p className="dashboard-empty" role="alert">暂时无法加载听写：{error}</p>}
        {!d && !error && <p className="dashboard-empty" role="status">正在准备听写…</p>}
        {d && st.stage === 'start' && <StartStep d={d} onStart={() => update({ stage: 'listen', pos: st.pos })} />}
        {d && st.stage === 'listen' && (
          <ListenStep d={d} pos={st.pos} pace={st.pace} onPos={(pos) => update({ pos })} onPace={(pace) => update({ pace })} onDone={() => update({ stage: 'photos', pos: total })} />
        )}
        {d && st.stage === 'photos' && <PhotoStep total={total} onLater={close} onSubmit={() => update({ stage: 'grading' })} />}
        {d && st.stage === 'grading' && <GradingStep onDone={() => update({ stage: 'result' })} />}
        {d && st.stage === 'result' && <ResultStep d={d} />}
        {d && (
          <button type="button" className="dictation-reset" onClick={() => { stopAudio(); update({ stage: 'start', pos: 0, pace: 'normal' }) }}>
            （试用版）从头再来一次
          </button>
        )}
      </main>
    </div>
  )
}

// ------------------------------------------------------------------ start

function StartStep({ d, onStart }: { d: DemoDictation; onStart: () => void }) {
  const [loaded, setLoaded] = useState(0)
  useEffect(() => {
    const urls = d.words.flatMap((w) => [w.audio, ...(w.homophone && w.sentenceAudio ? [w.sentenceAudio] : [])])
    void preload(urls, setLoaded)
  }, [d])
  const ready = loaded >= 1
  return (
    <section className="sticker dictation-card">
      <div className="dictation-start">
        <div>
          <h1 className="font-display text-3xl font-semibold">准备好纸和笔</h1>
          <p className="mt-2 text-lg text-ink-soft">一共 <strong className="text-ink">{d.words.length}</strong> 个词。每个词读两遍，听到后写下来。</p>
          <ol className="dictation-rules">
            <li><span>1</span>每个词写在一个格子里：<strong>上面英文，下面中文和词性</strong></li>
            <li><span>2</span>听不清可以按「再听一遍」，太快了可以「暂停」</li>
            <li><span>3</span>写完后拍照交给老师。纸上<strong>不用写名字</strong></li>
          </ol>
        </div>
        <SampleSheet />
      </div>
      <div className="dictation-start-actions">
        <Link to={`/dictation/sheet?n=${d.words.length}`} target="_blank" className="btn bg-white inline-flex items-center gap-2 px-5 text-lg"><Icon name="printer" size={20} /> 打印听写纸</Link>
        <Button tone="white" onClick={() => { unlockAudio(); sfx('good') }}><span className="inline-flex items-center gap-2"><Icon name="headphones" size={20} /> 试听声音</span></Button>
        <Button tone="grass" size="lg" disabled={!ready} onClick={() => { unlockAudio(); onStart() }}>
          {ready ? '开始听写' : `准备中 ${Math.round(loaded * 100)}%`}
        </Button>
      </div>
    </section>
  )
}

function SampleSheet() {
  return (
    <figure className="sample-figure">
      <SheetGrid
        variant="hand"
        label="听写纸的写法示例"
        boxes={[{ n: 1, en: 'sheep', zh: '绵羊', pos: 'n.' }, { n: 2, en: 'red', zh: '红色的', pos: 'adj.' }, { n: 3, en: 'run', zh: '跑', pos: 'v.' }, { n: 4 }, { n: 5 }, { n: 6 }]}
      />
      <figcaption>每个词写在一个格子里：上面英文，下面中文和词性</figcaption>
    </figure>
  )
}

// ------------------------------------------------------------------ listen

/** One reading loop per mount (./player.ts); this component only renders its snapshot. */
function ListenStep({ d, pos, pace, onPos, onPace, onDone }: { d: DemoDictation; pos: number; pace: Pace; onPos: (n: number) => void; onPace: (p: Pace) => void; onDone: () => void }) {
  const cb = useRef({ onPos, onDone })
  useEffect(() => { cb.current = { onPos, onDone } })
  const [player, setPlayer] = useState<DictationPlayer | null>(null)
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null)

  // start (or resume after a reload) at the saved word; leaving the app pauses (design §4.2)
  useEffect(() => {
    const p = new DictationPlayer(
      d.words,
      { pos, gapMs: PACE_GAP_MS[pace] },
      { play, stop: stopAudio, sleep, now: () => Date.now(), setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>) },
      (s) => { setSnap(s); cb.current.onPos(s.pos) },
      () => cb.current.onDone(),
      d.replayLimit,
    )
    setPlayer(p)
    p.start()
    const onHide = () => { if (document.hidden) p.pause() }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); p.dispose() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one loop per mount; pos/pace are only the starting point
  }, [d])

  if (!player || !snap) return null
  const setPace = (p: Pace) => { player.setGap(PACE_GAP_MS[p]); onPace(p) }
  const paces: Pace[] = ['slow', 'normal', 'fast']
  const { mode } = snap
  const ring = mode === 'reading' ? 1 : snap.remainingMs / snap.gapMs
  const word: DictationWord | undefined = d.words[snap.pos]
  if (!word) return null
  return (
    <section className="dictation-listen">
      <p className="dictation-count font-display" aria-live="polite">
        第 <strong>{word.n}</strong> 个<span> / 共 {d.words.length} 个</span>
      </p>
      <SheetGrid
        variant="hint"
        columns={1}
        className="write-hint"
        label={`写在第 ${word.n} 格：上面英文，下面中文和词性`}
        boxes={[{ n: word.n, en: '英文', zh: '中文', pos: '词性' }]}
      />
      <div className="dictation-stage">
        <Waveform active={mode === 'reading'} paused={mode === 'paused'} />
        <p className="dictation-status" role="status">
          {mode === 'reading' ? '仔细听…' : mode === 'waiting' ? '写下来' : '暂停了'}
        </p>
      </div>
      <div className="dictation-controls">
        {mode === 'paused' ? (
          <Button tone="grass" size="lg" onClick={() => player.resume()}><span className="inline-flex items-center gap-2"><Icon name="play" size={22} /> 继续</span></Button>
        ) : (
          <Button tone="white" size="lg" onClick={() => player.pause()}><span className="inline-flex items-center gap-2"><PauseGlyph /> 暂停</span></Button>
        )}
        <Button tone="sky" size="lg" disabled={!player.canReplay()} onClick={() => player.replay()}>
          <span className="inline-flex items-center gap-2"><Icon name="replay" size={22} /> 再听一遍</span>
        </Button>
        <button type="button" className="btn bg-sun dictation-next" onClick={() => player.next()} aria-label="下一个">
          <CountdownRing value={ring} />
          <span className="inline-flex items-center gap-1.5 text-xl">下一个 <Icon name="arrow-right" size={22} /></span>
        </button>
      </div>
      <div className="dictation-pace" role="group" aria-label="速度">
        <span>速度</span>
        {paces.map((p) => (
          <button key={p} type="button" aria-pressed={pace === p} onClick={() => setPace(p)}>{PACE_LABEL[p]}</button>
        ))}
      </div>
    </section>
  )
}

function PauseGlyph() {
  return <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.5" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1.5" fill="currentColor" /></svg>
}

function CountdownRing({ value }: { value: number }) {
  const r = 15, len = 2 * Math.PI * r
  return (
    <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true" className="shrink-0">
      <circle cx="19" cy="19" r={r} fill="none" stroke="rgb(41 58 49 / .15)" strokeWidth="4" />
      <circle cx="19" cy="19" r={r} fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - Math.max(0, Math.min(1, value)))} transform="rotate(-90 19 19)" style={{ transition: 'stroke-dashoffset 120ms linear' }} />
    </svg>
  )
}

// ------------------------------------------------------------------ photos

function PhotoStep({ total, onLater, onSubmit }: { total: number; onLater: () => void; onSubmit: () => void }) {
  const [photos, setPhotos] = useState<PreparedPhoto[]>([])
  const [busy, setBusy] = useState(false)
  const camera = useRef<HTMLInputElement>(null)
  const album = useRef<HTMLInputElement>(null)
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), [photos])

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, MAX_PHOTOS - photos.length)
    e.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      const ready = await Promise.all(files.map(preparePhoto))
      setPhotos((p) => [...p, ...ready])
      sfx('pop')
    } finally {
      setBusy(false)
    }
  }
  const remove = (id: string) => setPhotos((p) => p.filter((x) => x.id !== id))
  const full = photos.length >= MAX_PHOTOS

  return (
    <section className="sticker dictation-card">
      <div className="flex items-start gap-4">
        <Mascot size={92} mood="happy" />
        <div>
          <h1 className="font-display text-3xl font-semibold">听写完成！拍下你的听写纸</h1>
          <p className="mt-1 text-lg text-ink-soft">{total} 个词都要拍进去。一张拍不下，可以拍好几张（最多 {MAX_PHOTOS} 张）。</p>
        </div>
      </div>
      <ul className="photo-tips">
        <li>放平，光线亮一点</li>
        <li>整张纸都在照片里</li>
        <li>字要看得清楚</li>
      </ul>
      <div className="photo-grid">
        {photos.map((p, i) => (
          <figure key={p.id} className="photo-thumb">
            <img src={p.url} alt={`第 ${i + 1} 张照片`} />
            <span className="photo-index">{i + 1}</span>
            {p.problem && <figcaption className="photo-problem">{p.problem === 'dark' ? '照片有点暗，最好再拍一张' : '照片有点模糊，最好再拍一张'}</figcaption>}
            <button type="button" className="photo-remove" aria-label={`删除第 ${i + 1} 张`} onClick={() => remove(p.id)}>×</button>
          </figure>
        ))}
        {!full && (
          <div className="photo-add">
            <button type="button" className="btn bg-white" disabled={busy} onClick={() => camera.current?.click()}><Icon name="camera" size={22} /> 拍照</button>
            <button type="button" className="entry-link" disabled={busy} onClick={() => album.current?.click()}>从相册选</button>
          </div>
        )}
      </div>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void add(e)} />
      <input ref={album} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e)} />
      <div className="dictation-start-actions">
        <Button tone="white" onClick={onLater}>等会儿再拍</Button>
        <Button tone="grass" size="lg" disabled={!photos.length || busy} onClick={() => { sfx('good'); onSubmit() }}>
          {busy ? '处理照片…' : photos.length ? `交给老师（${photos.length} 张）` : '先拍照'}
        </Button>
      </div>
    </section>
  )
}

// ------------------------------------------------------------------ grading + result

function GradingStep({ onDone }: { onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 3500); return () => clearTimeout(t) }, [onDone])
  return (
    <section className="sticker dictation-card items-center text-center">
      <Mascot size={150} mood="think" />
      <h1 className="font-display text-3xl font-semibold">正在批改…</h1>
      <p className="text-lg text-ink-soft">一般不到一分钟。可以先去做别的，批好了首页会告诉你。</p>
      <div className="grading-dots" aria-hidden="true"><span /><span /><span /></div>
    </section>
  )
}

function ResultStep({ d }: { d: DemoDictation }) {
  const [items] = useState<GradedItem[]>(() => fakeGrade(d.words))
  const s = scoreOf(items)
  const [photo] = useState(() => drawMockPhoto(items))
  const [view, setView] = useState<'paper' | 'list'>('paper')
  const [picked, setPicked] = useState<number | null>(null)
  const pickedItem = items.find((x) => x.n === picked)
  const [burst, setBurst] = useState(false)
  useEffect(() => { const t = setTimeout(() => { setBurst(true); sfx('win') }, 300); return () => clearTimeout(t) }, [])
  const wrong = items.filter((x) => x.spelling === 'wrong' || x.spelling === 'blank')
  return (
    <section className="dictation-result">
      <div className="sticker result-head">
        <StarBurst show={burst} count={12} />
        <Mascot size={110} mood="happy" />
        <div className="min-w-0 flex-1">
          <p className="text-ink-soft">拼写</p>
          <p className="result-score font-display" aria-label={`拼写 ${s.correct} / ${s.total}`}><strong>{s.correct}</strong> / {s.total}</p>
          {s.pending > 0 && <p className="text-sm text-ink-soft">还有 {s.pending} 个老师确认中，确认后给出等级</p>}
          <p className="result-sub">中文意思写对了 {s.meaningRight} 个 · 词性写对了 {s.posRight} 个</p>
        </div>
        <div className="result-grade" data-letter={s.grade?.letter || 'none'} aria-label={s.grade ? `等级 ${s.grade.letter} ${s.grade.label}` : '等级待确认'}>
          {s.grade ? (<>{s.grade.letter && <strong className="font-display">{s.grade.letter}</strong>}<span>{s.grade.label}</span></>) : <span>等级<br />待确认</span>}
        </div>
      </div>
      <div className="sticker result-comment">
        <Icon name="chat" size={22} className="shrink-0 text-[var(--brand)]" />
        <p>{fakeComment(items)}</p>
      </div>
      <div className="result-tabs" role="tablist" aria-label="批改结果">
        <button type="button" role="tab" aria-selected={view === 'paper'} onClick={() => setView('paper')}>批改后的作业</button>
        <button type="button" role="tab" aria-selected={view === 'list'} onClick={() => setView('list')}>看列表</button>
      </div>
      {view === 'paper' ? (
        <>
          <MarkedPhoto photo={photo} items={items} score={s} selected={picked} onSelect={(n) => { setPicked(n); const x = items.find((i) => i.n === n); if (x) void play(x.audio) }} />
          {pickedItem ? <ul className="result-list"><ResultRow x={pickedItem} /></ul> : <p className="result-legend">点一个格子，可以听这个词、看正确写法。</p>}
        </>
      ) : (
        <ul className="result-list">
          {items.map((x) => <ResultRow key={x.n} x={x} />)}
        </ul>
      )}
      <p className="result-legend"><span className="pen-sample">✓</span> 拼对了　<span className="pen-sample">✗</span> 拼错了，旁边是正确写法　<span className="circled">圈</span> 中文、词性再看一看书上的写法</p>
      {wrong.length > 0 && (
        <div className="dictation-start-actions">
          <Link to="/review" className="btn bg-grass text-white inline-flex items-center gap-2 px-6 text-lg">去练习拼错的 {wrong.length} 个词 <Icon name="arrow-right" size={20} /></Link>
        </div>
      )}
    </section>
  )
}

/** 中文 / 词性 are never marked wrong: right ones plain, the rest circled with the book's answer (design §3.2, §4.4). */
function Soft({ ok, children, label }: { ok: boolean; children: string; label: string }) {
  return ok ? <span>{children}</span> : <span className="circled" aria-label={`圈出来：${label}，书上是 ${children}`}>{children}</span>
}

function ResultRow({ x }: { x: GradedItem }) {
  const right = x.spelling === 'correct'
  const pending = x.spelling === 'unclear'
  return (
    <li className="result-row" data-state={pending ? 'pending' : right ? 'right' : 'wrong'}>
      <span className="result-n">{x.n}</span>
      <span className="result-mark" aria-label={pending ? '老师确认中' : right ? '拼写对' : '拼写错'}>{pending ? '…' : right ? '✓' : '✗'}</span>
      <span className="result-word">
        {pending ? <span className="text-ink-soft">老师确认中</span> : right ? <strong className="font-word">{x.text}</strong> : (
          <>
            <s className="font-word">{x.readEn || '没写'}</s>
            <strong className="font-word">{x.text}</strong>
          </>
        )}
      </span>
      <span className="result-extra">
        <Soft ok={x.meaning === 'correct'} label="中文">{x.zh}</Soft>
        <Soft ok={x.pos === 'correct'} label="词性">{x.posKey}</Soft>
      </span>
      <button type="button" className="result-play" aria-label={`听 ${x.text}`} onClick={() => void play(x.audio)}><Icon name="play" size={16} /></button>
    </li>
  )
}

// ------------------------------------------------------------------ printable sheet

/** /dictation/sheet?n=20 — a blank numbered sheet (design §4.1), printed from the browser. */
export function DictationSheetPage() {
  const n = Math.min(50, Math.max(1, Number(new URLSearchParams(location.search).get('n')) || 20))
  return (
    <div className="dictation-sheet">
      <div className="sheet-actions print:hidden">
        <button type="button" className="btn bg-grass text-white px-6" onClick={() => window.print()}>打印</button>
      </div>
      <h1>听写 <span>日期 ________</span></h1>
      <p className="sheet-note">每个格子写一个词：上面写英文，下面写中文和词性。</p>
      {/* corner markers: the server finds them in the photo and computes every box's position (design §7) */}
      <div className="sheet-frame">
        <span className="sheet-corner tl" /><span className="sheet-corner tr" /><span className="sheet-corner bl" /><span className="sheet-corner br" />
        <SheetGrid variant="print" boxes={Array.from({ length: n }, (_, i) => ({ n: i + 1 }))} />
      </div>
    </div>
  )
}
