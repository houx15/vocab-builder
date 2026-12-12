import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { assetUrl, type Pack, type Sentence, type Text } from '../lib/content'
import { play, sfx, sleep, stopAudio } from '../lib/audio'
import { Button, Prompt, SpeakerButton, StarBurst } from '../components/ui'
import { mascotHappy } from '../components/Mascot'
import { useRecorder } from '../learn/common'
import { Avatar, PlainToken, TOKEN_CLS, TextView, TokenLine } from './TextView'
import { isDialogue, speakerIndex, speakerOf, tokensFor } from './tokens'
import { playRecording, stopRecordingPlayback, useMicRecorder } from './recorder'
import { Icon } from '../components/Icon'

type Mode = 'listen' | 'shadow'

/** 听读: whole text with karaoke highlighting driven by wordTimings. */
function ListenMode({ pack, text, onComplete, listened }: { pack: Pack; text: Text; onComplete: () => void; listened: boolean }) {
  const reduce = useReducedMotion()
  const [playing, setPlaying] = useState(false)
  const [cur, setCur] = useState<{ sid: string; ti: number } | null>(null)
  const runId = useRef(0)
  const els = useRef(new Map<string, HTMLElement>())

  useEffect(
    () => () => {
      runId.current++
      stopAudio()
    },
    [],
  )

  const playFrom = async (start: number) => {
    const my = ++runId.current
    setPlaying(true)
    for (let k = start; k < text.sentences.length; k++) {
      const s = text.sentences[k]
      const toks = tokensFor(pack, s, false)
      setCur({ sid: s.id, ti: -1 })
      els.current.get(s.id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' })
      let shown = -1
      let raf = 0
      let t0 = 0
      const tick = () => {
        const ms = performance.now() - t0
        const tok = toks.find((t) => t.timing && ms >= t.timing.startMs && ms < t.timing.endMs)
        const ti = tok ? tok.i : shown
        if (ti !== shown) {
          shown = ti
          setCur({ sid: s.id, ti })
        }
        raf = requestAnimationFrame(tick)
      }
      const p = play(assetUrl(s.audio))
      // play() starts the sound synchronously for preloaded audio, so the clock starts now
      t0 = performance.now()
      raf = requestAnimationFrame(tick)
      await p
      cancelAnimationFrame(raf)
      if (runId.current !== my) return
      await sleep(400)
      if (runId.current !== my) return
    }
    setPlaying(false)
    setCur(null)
    onComplete()
  }

  const stop = () => {
    runId.current++
    stopAudio()
    setPlaying(false)
    setCur(null)
  }

  return (
    <div className="w-full flex flex-col items-center gap-3">
      <TextView
        pack={pack}
        text={text}
        groupPhrases={false}
        activeId={cur?.sid ?? null}
        dimInactive={playing}
        sentenceRef={(id, el) => {
          if (el) els.current.set(id, el)
          else els.current.delete(id)
        }}
        onSentenceTap={(s) => void playFrom(text.sentences.indexOf(s))}
        renderToken={(s, t) => {
          if (!t.core || cur?.sid !== s.id) return <PlainToken tok={t} />
          const on = cur.ti === t.i
          const read = cur.ti > t.i
          return (
            <motion.span
              className={`${TOKEN_CLS} ${on ? 'bg-sun' : ''} ${read ? 'text-grape' : ''}`}
              animate={{ scale: on && !reduce ? 1.12 : 1, y: on && !reduce ? -3 : 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 25 }}
            >
              {t.lead}
              {t.core}
              {t.trail}
            </motion.span>
          )
        }}
      />
      <div className="h-[80px] flex items-center" data-qa-busy={playing || undefined}>
        {playing ? (
          <Button tone="coral" onClick={stop}>
            <span className="inline-flex items-center gap-1"><Icon name="stop" size={20} />停一停</span>
          </Button>
        ) : (
          <Button tone="sky" size="lg" onClick={() => void playFrom(0)} data-qa-next={!listened || undefined}>
            ▶ 从头听
          </Button>
        )}
      </div>
    </div>
  )
}

type ShadowStep = 'listening' | 'ready' | 'recording' | 'review'

/** 跟读: per sentence — listen → record → hear yourself → next. Falls back to listen + tap. */
function ShadowMode({ pack, text, onComplete }: { pack: Pack; text: Text; onComplete: () => void }) {
  const mic = useMicRecorder()
  const [k, setK] = useState(0)
  const [step, setStep] = useState<ShadowStep>('listening')
  const [myUrl, setMyUrl] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
  const runId = useRef(0)
  const s: Sentence = text.sentences[k]
  const noMic = mic.status === 'denied' || mic.status === 'unsupported'

  const listen = useCallback(async () => {
    const my = ++runId.current
    stopRecordingPlayback()
    setStep('listening')
    await sleep(300)
    if (runId.current !== my) return
    await play(assetUrl(s.audio))
    if (runId.current !== my) return
    setStep((st) => (st === 'listening' ? 'ready' : st))
  }, [s.audio])

  useEffect(() => {
    setMyUrl(null)
    void listen()
    return () => {
      runId.current++
      stopAudio()
    }
  }, [s.id, listen])

  const startRec = async () => {
    const my = ++runId.current
    const ok = await mic.start(s.id, async (url) => {
      setMyUrl(url)
      setStep('review')
      sfx('pop')
      await sleep(200)
      if (my === runId.current) await playRecording(url)
    }, { unitId: pack.unit.id, textId: text.id, activity: 'T3_readalong' })
    if (my !== runId.current) return
    if (ok) setStep('recording')
    else setStep('ready')
  }

  const next = () => {
    runId.current++
    stopRecordingPlayback()
    if (k + 1 >= text.sentences.length) {
      setFinished(true)
      mascotHappy()
      sfx('win')
      onComplete()
    } else setK(k + 1)
  }

  if (finished)
    return (
      <div className="relative flex flex-col items-center gap-5 py-8">
        <StarBurst show />
        <p className="text-3xl font-display">读完啦，真棒！</p>
        <Button tone="white" onClick={() => { setFinished(false); setK(0) }}>
          <span className="inline-flex items-center gap-1"><Icon name="replay" size={22} />再读一遍</span>
        </Button>
      </div>
    )

  const name = isDialogue(text) ? speakerOf(text, s) : null
  return (
    <div className="w-full flex flex-col items-center gap-4">
      <div className="flex gap-1.5">
        {text.sentences.map((x, n) => (
          <span key={x.id} className={`w-3 h-3 rounded-full ${n < k ? 'bg-grass' : n === k ? 'bg-sun' : 'bg-ink/15'}`} />
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div
          key={s.id}
          initial={{ opacity: 0, x: 50 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -50 }}
          className="sticker bg-white w-full px-5 py-4 flex items-center gap-4"
        >
          {name && <Avatar name={name} idx={speakerIndex(text, name)} />}
          <div className="flex-1 min-w-0">
            <TokenLine>
              {tokensFor(pack, s).map((t) => (
                <PlainToken key={t.i} tok={t} />
              ))}
            </TokenLine>
            <p className="text-lg text-ink-soft px-1.5">{s.zh}</p>
          </div>
          <SpeakerButton url={assetUrl(s.audio)} />
        </motion.div>
      </AnimatePresence>

      {noMic && (
        <p className="text-lg text-ink-soft text-center bg-sun/25 rounded-2xl px-4 py-2">
          {mic.status === 'denied' ? '没有打开麦克风也没关系！' : '这台设备现在不能录音，没关系！'}听一句，跟着小声说一说，再点一下继续
        </p>
      )}

      <div className="min-h-[120px] flex items-center justify-center gap-4 flex-wrap">
        {step === 'listening' && <p className="text-2xl font-display text-ink-soft"><span className="inline-flex items-center gap-2"><Icon name="ear" size={26} />先听一听…</span></p>}
        {!noMic && step === 'ready' && (
          <motion.button
            type="button"
            onClick={() => void startRec()}
            data-qa-next
            whileTap={{ scale: 0.92 }}
            className="btn bg-coral text-white w-[104px] h-[104px] text-5xl flex items-center justify-center"
            aria-label="开始录音"
          >
            <Icon name="mic" size={48} />
          </motion.button>
        )}
        {!noMic && step === 'ready' && <p className="text-2xl font-display">轮到你读啦！点话筒开始</p>}
        {step === 'recording' && (
          <>
            <motion.button
              type="button"
              onClick={mic.stop}
              data-qa-next
              animate={{ scale: [1, 1.08, 1] }}
              transition={{ duration: 1, repeat: Infinity }}
              className="btn bg-coral text-white w-[104px] h-[104px] text-4xl flex items-center justify-center ring-8 ring-coral/30"
              aria-label="停止录音"
            >
              <Icon name="stop" size={44} />
            </motion.button>
            <p className="text-2xl font-display">正在录音…读完点一下</p>
          </>
        )}
        {step === 'review' && myUrl && (
          <>
            <Button tone="sky" onClick={() => void playRecording(myUrl)}>
              ▶ 听我的
            </Button>
            <Button tone="white" onClick={() => void startRec()}>
              <span className="inline-flex items-center gap-1"><Icon name="mic" size={22} />再录一次</span>
            </Button>
          </>
        )}
        {(step === 'review' || (noMic && step === 'ready')) && (
          <Button tone="grass" onClick={next} data-qa-next>
            {k + 1 >= text.sentences.length ? '读完了 ✓' : '下一句 →'}
          </Button>
        )}
      </div>
    </div>
  )
}

/** T3 一起读 (spec 5.3). Records T3_complete when a mode is completed. */
export function T3Read({ pack, text, onDone }: { pack: Pack; text: Text; onDone: () => void }) {
  const { rec } = useRecorder(pack)
  const [mode, setMode] = useState<Mode>('listen')
  const [done, setDone] = useState<Set<Mode>>(new Set())

  const complete = (m: Mode) => {
    rec('T3_complete', null, true, { answer: m })
    mascotHappy()
    setDone((d) => new Set(d).add(m))
  }

  const tab = (m: Mode, label: string) => (
    <button
      type="button"
      onClick={() => {
        sfx('tap')
        stopAudio()
        setMode(m)
      }}
      className={`btn px-6 text-xl ${mode === m ? 'bg-sun' : 'bg-white'}`}
    >
      {label}
      {done.has(m) ? ' ✓' : ''}
    </button>
  )

  return (
    <div className="w-full max-w-[920px] mx-auto flex flex-col items-center gap-3">
      <div className="flex gap-3">
        {tab('listen', '听读')}
        {tab('shadow', '跟读')}
      </div>
      <Prompt>{mode === 'listen' ? '听课文，看看读到哪个词了（点句子可以从这里听）' : '听一句，跟着读一句'}</Prompt>
      {mode === 'listen' ? (
        <ListenMode pack={pack} text={text} onComplete={() => complete('listen')} listened={done.has('listen')} />
      ) : (
        <ShadowMode pack={pack} text={text} onComplete={() => complete('shadow')} />
      )}
      <div className="h-[72px] flex items-center gap-4">
        {done.has('listen') && !done.has('shadow') && mode === 'listen' && (
          <Button tone="grape" onClick={() => setMode('shadow')} data-qa-next>
            <span className="inline-flex items-center gap-1">去跟读<Icon name="mic" size={22} /></span>
          </Button>
        )}
        {/* shadow reading is part of the step (spec 5.3); without a mic it becomes "listen, tap to continue" */}
        {done.has('shadow') && (
          <Button tone="grass" onClick={onDone} data-qa-next>
            继续 →
          </Button>
        )}
      </div>
    </div>
  )
}
