import { LessonLoading } from '../components/LessonLoading'
import { ReturnLink, usePupilBack } from '../student/pupilBack'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Button } from '../components/ui'
import { scoreDictation } from './grade'
import { MarkedPhoto } from './MarkedPhoto'
import { ApiFailure,api,call } from '../lib/api'
import { play, preload, sfx, sleep, stopAudio, unlockAudio } from '../lib/audio'
import { onOutboxDelivered, useOutboxSummary } from '../lib/outbox'
import { useSession } from '../lib/session'
import { effectiveMood, isSproutKind, stageFromLeaves, type SproutMood } from '../lib/sprout'
import {
  claimWateringOnce,
  computeGainedWords,
  preloadWateringAssets,
  syncGardenAfterEndWatering,
} from '../lib/watering'
import { WateringMoment } from '../student/WateringMoment'
import { formatDueBadge } from '../student/PupilHomePage'
import { AnswerList } from './AnswerList'
import { fetchActivity, type Activity } from './assignment'
import { DEMO_ID, PACE_GAP_MS, PACE_LABEL, readProgress, readingsFor, writeProgress, type Pace, type Progress } from './practice'
import { PhotoStep } from './PhotoStep'
import { SelfCheckStep } from './SelfCheckStep'
import { DictationPlayer, type PlayerItem, type PlayerSnapshot } from './player'
import { SheetGrid } from './SheetGrid'
import { Waveform } from './Waveform'
import './dictation.css'

export function DictationPage() {
  const { attemptId = '' } = useParams()
  const student = useSession((s) => s.student?.id)
  if (!student) return null
  return <Session key={student + attemptId} id={attemptId} student={student} />
}

function Session({ id, student }: { id: string; student: string }) {
  const { back } = usePupilBack(id === DEMO_ID ? '/books' : '/home')
  const [d, setD] = useState<Activity>()
  const [st, setSt] = useState<Progress>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [version, setVersion] = useState(0)
  const [queuedLocal, setQueuedLocal] = useState(false)
  const outbox = useOutboxSummary(student)
  const failedPaper = outbox.failedItems.find(e => 'dictationId' in e && e.dictationId === id)
  const garden = useSession((s) => s.garden)
  const [wateringInfo, setWateringInfo] = useState<{ play: boolean; prevMood: SproutMood; gained: number } | null>(null)

  useEffect(() => {
    const g = useSession.getState().garden
    preloadWateringAssets(isSproutKind(g?.sproutKind) ? g.sproutKind : 'sprout2', g ? stageFromLeaves(g.leaves) : 0)
  }, [])

  const triggerFinishWatering = (dictationId: string, online: boolean) => {
    const beforeGarden = useSession.getState().garden
    const prevMood = effectiveMood(beforeGarden)
    const prevLeaves = beforeGarden?.leaves
    const shouldPlay = claimWateringOnce(student, `dictation:${dictationId}`)
    setWateringInfo({ play: shouldPlay, prevMood, gained: 0 })
    if (shouldPlay) {
      useSession.getState().markGardenWell()
      syncGardenAfterEndWatering(student, useSession.getState().garden, 0)
    }
    if (online) {
      void useSession.getState().loadGarden().then((g) => {
        if (!g) return
        const gained = computeGainedWords(prevLeaves, g.leaves)
        setWateringInfo((cur) => (cur ? { ...cur, gained } : cur))
        if (shouldPlay) {
          useSession.getState().markGardenWell()
          syncGardenAfterEndWatering(student, g, gained)
        }
      })
    }
  }

  // Re-read this paper after reconnect. A delivery for another paper is not proof of receipt.
  useEffect(() => {
    if (!queuedLocal) return
    return onOutboxDelivered((owner, kinds) => {
      if (owner === student && (kinds.has('dictation_photos') || kinds.has('dictation_check'))) {
        setVersion(n => n + 1)
      }
    })
  }, [queuedLocal, student])

  useEffect(() => {
    let live = true
    void fetchActivity(id).then((task) => {
      if (!live) return
      if (task.id !== id || (task.status !== 'practice' && task.studentId !== student)) {
        setError('找不到这份听写，请回到首页看看。')
        return
      }
      if (!task.words.length) {
        setError('暂时没有可听写的单词，请找老师确认教材是否已开通。')
        return
      }
      if (task.status === 'published' || task.status === 'submitted') {
        writeProgress(student, task, null)
        setQueuedLocal(false)
        setWateringInfo(null)
        setError('')
      }
      setSt(readProgress(student, id, task))
      setD(task)
    }, (e) => {
      if (live) setError(e instanceof ApiFailure ? e.message : '听写内容没有加载成功，请检查网络后再试。')
    }).finally(() => { if (live) setRefreshing(false) })
    return () => { live = false; stopAudio() }
  }, [id, student, version])

  const [tools,setTools] = useState<HTMLDivElement|null>(null)
  const photoScore = d?.status==='published' && d.photos?.length ? scoreDictation(d.verdicts.map(v=>v.spelling)) : null
  const [retake,setRetake]=useState(false)
  const [appealing,setAppealing]=useState(false)
  useEffect(()=>{
    if (!d || d.status!=='submitted' || d.marking==='unreadable' || retake) return
    const timer=setTimeout(()=>setVersion(v=>v+1),d.marking==='working'?3500:15000)
    return ()=>clearTimeout(timer)
  },[d,version,retake])
  async function appeal(index:number,withdraw:boolean){
    if(!d||d.status==='practice'||appealing)return
    setAppealing(true)
    try{
      const updated=await call(api.POST('/me/dictations/{id}/appeal',{params:{path:{id:d.id}},body:{index,withdraw}}))
      setD({...updated,photos:d.photos})
    }catch{setError('申诉状态已更新，请刷新');setVersion(v=>v+1)}
    finally{setAppealing(false)}
  }
  const refresh = () => {
    setError('')
    setRefreshing(true)
    setVersion((n) => n + 1)
  }
  const close = () => {
    stopAudio()
    void useSession.getState().loadGarden()
    void useSession.getState().loadHome()
    back()
  }
  const update = (next: Progress) => {
    if (!d) return
    writeProgress(student, d, next)
    setSt(next)
  }
  const editable = d?.status === 'practice' || d?.status === 'assigned'
  const total = d?.words.length ?? 0
  const completed = editable ? st?.pos ?? 0 : total
  const demo = id === DEMO_ID

  return (
    <div className="paper flex min-h-dvh flex-col">
      <header className="lesson-top">
        <div className="lesson-toolbar">
          <button type="button" className="btn bg-white px-3" aria-label="离开听写" onClick={close}><Icon name="arrow-left" size={22} /></button>
          {photoScore ? <>
            <strong className="whitespace-nowrap font-display text-xl">{photoScore.correct} / {photoScore.total-photoScore.pending} {photoScore.grade?.letter}</strong>
            <div ref={setTools} className="paper-controls"/>
          </> : <>
          <span className="lesson-part font-display">{demo || (d && d.status !== 'practice' && d.selfCheck) ? '自己练听写' : '听写作业'}</span>
          {completed > 0 && <div className="lesson-track flex-1" role="progressbar" aria-label="听写进度" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={completed}>
            <div style={{ width: `${completed * 100 / (total || 1)}%` }} />
          </div>}
          {!demo && <span className="dictation-title font-display text-ink-soft">{d?.title}</span>}
          </>}
        </div>
      </header>
      <main className="dictation-main" data-photo={!!photoScore}>
        {!queuedLocal && outbox.pendingCount > 0 && (
          <p className="mb-3 rounded-xl border border-[#ebd7a4] bg-[#fbf4dd] px-4 py-2 text-xs font-semibold text-[#7d5712]" role="status">
            还有 {outbox.pendingCount} 份没交上，联网后会自动交。
          </p>
        )}
        {notice && (
          <p className="mb-3 rounded-xl border border-[#ebd7a4] bg-[#fbf4dd] px-4 py-2.5 text-sm font-semibold text-[#7d5712]" role="status">
            {notice}
          </p>
        )}
        {queuedLocal && (
          <section className="sticker dictation-card items-center text-center">
            <WateringMoment
              kind={isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'}
              stage={stageFromLeaves(garden?.leaves ?? 0)}
              fromMood={wateringInfo?.prevMood ?? 'well'}
              gained={wateringInfo?.gained ?? 0}
              play={wateringInfo?.play ?? false}
              mode="complete"
            />
            <h1 className="font-display text-2xl font-semibold">{failedPaper ? '还没交上' : '已保存在本机'}</h1>
            <p className="text-base text-ink-soft">{failedPaper ? failedPaper.error || '请回首页查看。' : '联网后会自动交上，不用重复提交。'}</p>
            <div className="dictation-start-actions">
              {error && <Button tone="white" onClick={refresh} disabled={refreshing}>刷新结果</Button>}
              <Button tone="grass" onClick={close}>返回</Button>
            </div>
          </section>
        )}
        {d && error && <p className="entry-error" role="alert">{error}</p>}
        {!d && <LessonLoading key={version} name="听写" error={error} retry={refresh} back={close} />}
        {d?.status==='submitted'&&d.marking==='unreadable'&&retake&&<PhotoStep d={d} onLater={()=>setRetake(false)} onSubmitted={result=>{setD(result);setRetake(false)}}/>}
        {d?.status === 'submitted' && !retake && (
          <section className="sticker dictation-card items-center text-center">
            <WateringMoment
              kind={isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'}
              stage={stageFromLeaves(garden?.leaves ?? 0)}
              fromMood={wateringInfo?.prevMood ?? 'well'}
              gained={wateringInfo?.gained ?? 0}
              play={wateringInfo?.play ?? false}
              mode="complete"
            />
            <h1 className="font-display text-3xl font-semibold">{d.marking==='working'?'批改中':d.marking==='unreadable'?'照片看不清':d.marking==='waiting'?'等老师批改':'已交给老师'}</h1>
            {d.marking==='unreadable'&&<Button tone="grass" onClick={()=>setRetake(true)}>重拍</Button>}
            {d.marking==='working'||d.marking==='unreadable'? null:d.photoCount > 0 ? (
              <p className="text-lg">提交了 {d.photoCount} 张照片，等待老师核对。你可以先回首页，稍后再看结果。</p>
            ) : (
              <p className="text-lg" role="status">作业照片已过期，结果还没发布。请联系老师重新布置听写。</p>
            )}
            {d.marking!=='unreadable' && <Button tone="grass" onClick={close}>返回</Button>}
          </section>
        )}
        {d?.status==='published'&&!!d.photos?.length&&<MarkedPhoto tools={tools} paper={d} onAppeal={appeal} disabled={appealing}/>}
        {d?.status === 'published' && <AnswerList d={d} fallback={demo ? '/books' : '/home'} />}
        {!queuedLocal && editable && st && (
          <>
            {(st.stage === 'start' || st.stage === 'listen') && <Reading d={d} st={st} update={update} />}
            {st.stage === 'photos' && d.status === 'assigned' && d.selfCheck && (
              <SelfCheckStep
                d={d}
                onLater={close}
                onChecked={(result) => {
                  writeProgress(student, d, null)
                  triggerFinishWatering(d.id, true)
                  setD(result)
                }}
                onQueuedOffline={() => {
                  triggerFinishWatering(d.id, false)
                  setQueuedLocal(true)
                }}
                onHandOffToTeacher={(msg) => {
                  setNotice(msg)
                  refresh()
                }}
              />
            )}
            {st.stage === 'photos' && d.status === 'assigned' && !d.selfCheck && (
              <PhotoStep
                d={d}
                onLater={close}
                onQueuedOffline={() => {
                  triggerFinishWatering(d.id, false)
                  setQueuedLocal(true)
                }}
                onSubmitted={(result) => {
                  writeProgress(student, d, null)
                  triggerFinishWatering(d.id, true)
                  void useSession.getState().loadHome()
                  setD(result)
                }}
              />
            )}
            {st.stage === 'result' && d.status === 'practice' && <AnswerList d={d} fallback="/books" />}
            {st.stage !== 'start' && (
              <button type="button" className="dictation-reset" onClick={() => {
                const prompt = st.stage === 'photos' ? '要从第 1 个词重新开始吗？' : '要清空这次的进度，从第 1 个词重新开始吗？'
                if (!window.confirm(prompt)) return
                stopAudio()
                update({ stage: 'start', pos: 0, pace: d.pace })
              }}>重新听写</button>
            )}
          </>
        )}
      </main>
    </div>
  )
}

/** Network and audio work is confined to the reading steps. A missing pack must
 * never prevent submitting photos or seeing a published result. */
function Reading({ d, st, update }: { d: Activity; st: Progress; update: (s: Progress) => void }) {
  const [readings, setReadings] = useState<PlayerItem[]>()
  const [loaded, setLoaded] = useState(0)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    const prepare = async () => {
      const items = await readingsFor(d.words)
      if (!live) return
      const urls = items.flatMap((item) => item.sentenceAudio ? [item.audio, item.sentenceAudio] : [item.audio])
      let unavailable = false
      await preload(urls, (progress) => { if (live) setLoaded(progress) }, () => { unavailable = true })
      if (!live) return
      if (unavailable) setFailed(true)
      else setReadings(items)
    }
    void prepare().catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [d, retry])

  if (!readings || failed) return <LessonLoading key={retry} name="听写"
    progress={loaded || undefined} error={failed ? '读音加载失败' : undefined}
    retry={() => { setFailed(false); setLoaded(0); setRetry((n) => n + 1) }} />
  if (st.stage === 'listen') return (
    <ListenStep readings={readings} pos={st.pos} pace={st.pace}
      onPos={(pos) => update({ ...st, pos })}
      onPace={(pace) => update({ ...st, pace })}
      onDone={() => update({ ...st, stage: d.status === 'practice' ? 'result' : 'photos', pos: d.words.length })} />
  )

  return (
    <section className="sticker dictation-card">
      <div className="dictation-start">
        <div>
          <h1 className="font-display text-3xl font-semibold">准备好纸和笔</h1>
          <p className="mt-2 text-lg text-ink-soft">{d.status === 'practice' && `${d.title} · `}一共 <strong className="text-ink">{d.words.length}</strong> 个词，每个词读两遍。</p>
          {d.dueAt && (() => {
            const due = formatDueBadge(d.dueAt)
            if (!due) return null
            const text = due.tone === 'normal' ? `${due.label}截止` : due.label
            return (
              <p className="mt-2 text-ink-soft">
                <time dateTime={d.dueAt}>{text}</time>
              </p>
            )
          })()}
          <ol className="dictation-rules">
            <li><span>1</span><p>普通纸也可以。照着示例画格子，按顺序写上编号。</p></li>
            <li><span>2</span><p>一格写一个词，<strong>上面英文，下面词性和中文</strong>。没听清可以重听，没写完可以暂停。</p></li>
            <li><span>3</span><p>{d.status === 'practice' ? '写完自己对答案，不用拍照，也不会交给老师。' : d.selfCheck ? '写完自己对照答案勾选对错，答对也能给小芽攒叶子。' : '写完给听写纸拍照，交给老师核对。'}</p></li>
          </ol>
        </div>
        <SampleSheet />
      </div>
      <div className="dictation-start-actions">
        <Link to={`/dictation/sheet?n=${d.words.length}`} state={{ from: location.pathname + location.search }} className="btn bg-white inline-flex items-center gap-2 px-5 text-lg"><Icon name="printer" size={20} /> 打印听写纸</Link>
        <Button tone="white" onClick={() => { unlockAudio(); sfx('good') }}><span className="inline-flex items-center gap-2"><Icon name="headphones" size={20} /> 试听声音</span></Button>
        <Button tone="grass" size="lg" onClick={() => { unlockAudio(); update({ ...st, stage: 'listen' }) }}>
          开始听写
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
      <figcaption>n. 是名词，adj. 是形容词，v. 是动词。</figcaption>
    </figure>
  )
}

// ------------------------------------------------------------------ listen

/** One reading loop per mount (./player.ts); this component only renders its snapshot. */
function ListenStep({ readings, pos, pace, onPos, onPace, onDone }: { readings: PlayerItem[]; pos: number; pace: Pace; onPos: (n: number) => void; onPace: (p: Pace) => void; onDone: () => void }) {
  const cb = useRef({ onPos, onDone })
  useEffect(() => { cb.current = { onPos, onDone } })
  const [player, setPlayer] = useState<DictationPlayer | null>(null)
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null)

  // start (or resume after a reload) at the saved word; leaving the app pauses (design §4.2)
  useEffect(() => {
    let last = pos
    const p = new DictationPlayer(
      readings,
      { pos, gapMs: PACE_GAP_MS[pace] },
      { play, stop: stopAudio, sleep, now: () => Date.now(), setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>) },
      (s) => {
        setSnap(s)
        if (s.pos !== last) { last = s.pos; cb.current.onPos(s.pos) }
      },
      () => cb.current.onDone(),
    )
    setPlayer(p)
    p.start()
    const onHide = () => { if (document.hidden) p.pause() }
    onHide()
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); p.dispose() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one loop per mount; pos/pace are only the starting point
  }, [readings])

  if (!player || !snap) return null
  const setPace = (p: Pace) => { player.setGap(PACE_GAP_MS[p]); onPace(p) }
  const paces: Pace[] = ['slow', 'normal', 'fast']
  const { mode } = snap
  const ring = mode === 'reading' ? 1 : snap.remainingMs / snap.gapMs
  const number = snap.pos + 1
  return (
    <section className="dictation-listen">
      <p className="dictation-count font-display" aria-live="polite">
        第 <strong>{number}</strong> 个<span> / 共 {readings.length} 个</span>
      </p>
      <SheetGrid
        variant="hint"
        columns={1}
        className="write-hint"
        label={`写在第 ${number} 格：上面英文，下面词性和中文`}
        boxes={[{ n: number, en: '英文', zh: '中文', pos: '词性' }]}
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
        <button type="button" className="btn bg-sun dictation-next" onClick={() => player.next()}>
          <CountdownRing value={ring} />
          <span className="inline-flex items-center gap-1.5 text-xl">{number === readings.length ? '写好了' : '下一个'} <Icon name="arrow-right" size={22} /></span>
        </button>
      </div>
      <div className="dictation-pace" role="group" aria-label="速度">
        <span>留给我写字的时间</span>
        {paces.map((p) => (
          <button key={p} type="button" aria-pressed={pace === p} onClick={() => setPace(p)}>{PACE_LABEL[p]} · {PACE_GAP_MS[p] / 1000} 秒</button>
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

// ------------------------------------------------------------------ printable sheet

/** /dictation/sheet?n=20 — a blank numbered sheet (design §4.1), printed from the browser. */
export function DictationSheetPage() {
  const params = new URLSearchParams(location.search)
  const n = Math.min(50, Math.max(1, Math.floor(Number(params.get('n')) || 20)))
  const back = <><Icon name="arrow-left" size={18} />返回</>
  return (
    <div className="dictation-sheet">
      <div className="sheet-actions print:hidden">
        {params.get('teacher') === '1' ? (
          <button type="button" className="btn bg-white px-5" onClick={() => {
            if (history.length === 1) window.close()
            else location.assign('/teacher/data')
          }}>{back}</button>
        ) : <ReturnLink className="btn bg-white px-5">{back}</ReturnLink>}
        <button type="button" className="btn bg-grass text-white px-6" onClick={() => window.print()}>打印</button>
      </div>
      <h1>听写 <span>日期 ________</span></h1>
      <p className="sheet-note">每个格子写一个词：上面写英文，下面写词性和中文。</p>
      <div className="sheet-frame">
        <span className="sheet-corner tl" /><span className="sheet-corner tr" /><span className="sheet-corner bl" /><span className="sheet-corner br" />
        <SheetGrid variant="print" boxes={Array.from({ length: n }, (_, i) => ({ n: i + 1 }))} />
      </div>
    </div>
  )
}
