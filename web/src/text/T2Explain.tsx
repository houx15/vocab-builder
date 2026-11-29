import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { assetUrl, type Pack, type Sentence, type Text } from '../lib/content'
import { play, sleep, stopAudio } from '../lib/audio'
import { Button, Prompt, SpeakerButton } from '../components/ui'
import { Mascot, mascotHappy } from '../components/Mascot'
import { useRecorder } from '../learn/common'
import { Avatar } from './TextView'
import { escapeRe, isDialogue, speakerIndex, speakerOf } from './tokens'
import { Icon } from '../components/Icon'

const BLANK = '___'

/** Splits "I like the ___." and finds which word fills the blank in the original sentence. */
function analysePattern(sentence: string, pattern: string): { before: string; after: string; original: string | null } | null {
  const at = pattern.indexOf(BLANK)
  if (at < 0) return null
  const before = pattern.slice(0, at)
  const after = pattern.slice(at + BLANK.length)
  const word = "([A-Za-z][A-Za-z'-]*)"
  const re = before.trim() ? new RegExp(escapeRe(before) + word, 'i') : new RegExp(word + escapeRe(after.replace(/[.!?]+$/, '')), 'i')
  return { before, after, original: re.exec(sentence)?.[1] ?? null }
}

/** Phases shown cumulatively: 0 sentence · 1 chunks · 2 pattern + substitutions · 3 mascot note. */
type Phase = 0 | 1 | 2 | 3

function KeySentence({ text, s, onNext, last }: { text: Text; s: Sentence; onNext: () => void; last: boolean }) {
  const reduce = useReducedMotion()
  const ex = s.keyExplanation
  const pat = useMemo(() => (ex ? analysePattern(s.text, ex.pattern) : null), [s.text, ex])
  const [phase, setPhase] = useState<Phase>(0)
  const [fill, setFill] = useState(-1) // -1 = original word, k = substitutions[k]
  const runId = useRef(0)

  const run = useCallback(async () => {
    const my = ++runId.current
    const alive = () => runId.current === my
    setPhase(0)
    setFill(-1)
    await sleep(350)
    if (!alive()) return
    await play(assetUrl(s.audio))
    if (!alive() || !ex) return
    setPhase(1)
    await sleep(ex.chunks.length * 350 + 1100)
    if (!alive()) return
    setPhase(2)
    if (pat) {
      await sleep(1300)
      for (let k = 0; k < ex.substitutions.length; k++) {
        if (!alive()) return
        setFill(k)
        await sleep(450)
        if (!alive()) return
        await play(assetUrl(ex.substitutions[k].audio))
        await sleep(700)
      }
    }
    if (!alive()) return
    setPhase(3)
    mascotHappy()
  }, [s.audio, ex, pat])

  useEffect(() => {
    void run()
    return () => {
      runId.current++
      stopAudio()
    }
  }, [run])

  const fillWord = fill < 0 ? (pat?.original ?? '') : (ex?.substitutions[fill]?.word ?? '')
  const name = isDialogue(text) ? speakerOf(text, s) : null

  return (
    <div className="w-full flex flex-col items-center gap-4">
      {/* 1. whole sentence */}
      <div className="sticker w-full px-5 py-3 flex items-center gap-4 bg-white">
        {name && <Avatar name={name} idx={speakerIndex(text, name)} />}
        <div className="flex-1 min-w-0">
          <p className="font-word text-[2rem] leading-tight">{s.text}</p>
          <p className="text-lg text-ink-soft">{s.zh}</p>
        </div>
        <SpeakerButton url={assetUrl(s.audio)} />
      </div>

      {/* 2. chunks with zh */}
      <div className="min-h-[104px] flex flex-wrap justify-center gap-3">
        {phase >= 1 &&
          ex?.chunks.map((c, k) => (
            <motion.div
              key={k}
              initial={{ opacity: 0, y: reduce ? 0 : 20, scale: reduce ? 1 : 0.8 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: k * 0.35, type: 'spring', stiffness: 300, damping: 18 }}
              className="sticker px-4 py-2 flex flex-col items-center bg-sky/15"
            >
              <span className="font-word text-[1.75rem]">{c.en}</span>
              <span className="text-lg text-ink-soft">{c.zh}</span>
            </motion.div>
          ))}
      </div>

      {/* 3. pattern + substitutions sliding into the blank */}
      <div className="min-h-[96px] flex items-center justify-center">
        {phase >= 2 && ex && (
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="sticker bg-sun/40 px-6 py-3 flex items-center gap-2 font-word text-[2rem]">
            {pat ? (
              <>
                <span>{pat.before.trim()}</span>
                <span className="relative inline-flex items-center justify-center min-w-[150px] h-[64px] rounded-2xl border-[3px] border-dashed border-ink/50 bg-white overflow-hidden px-3">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={fill}
                      initial={reduce ? { opacity: 0 } : { x: 120, opacity: 0 }}
                      animate={{ x: 0, y: 0, opacity: 1 }}
                      exit={reduce ? { opacity: 0 } : { y: 40, opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                      className={`font-bold ${fill >= 0 ? 'text-grape' : 'text-ink'}`}
                    >
                      {fillWord || '?'}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <span>{pat.after.trim()}</span>
              </>
            ) : (
              <span>{ex.pattern}</span>
            )}
          </motion.div>
        )}
      </div>

      {/* 4. mascot explains */}
      <div className="min-h-[120px] w-full flex items-center justify-center gap-3">
        {phase >= 3 && ex && (
          <>
            <Mascot size={104} />
            <motion.div
              initial={{ opacity: 0, x: -16, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              className="relative sticker bg-white px-5 py-3 text-xl leading-relaxed max-w-[560px]"
            >
              <span className="absolute -left-[14px] top-1/2 -translate-y-1/2 w-0 h-0 border-y-[10px] border-y-transparent border-r-[14px] border-r-[var(--line)]" />
              {ex.noteZh}
            </motion.div>
          </>
        )}
      </div>

      <div className="flex gap-4">
        <Button tone="white" onClick={() => void run()}>
          <span className="inline-flex items-center gap-1"><Icon name="replay" size={22} />重播</span>
        </Button>
        <motion.div animate={phase >= 3 && !reduce ? { scale: [1, 1.06, 1] } : {}} transition={{ duration: 1.2, repeat: Infinity }}>
          <Button tone="grass" onClick={onNext} data-qa-next={phase >= 3 || undefined}>
            {last ? '继续 →' : '下一句 →'}
          </Button>
        </motion.div>
      </div>
    </div>
  )
}

/** T2 重点句讲解 (spec 5.2). Only records viewing. */
export function T2Explain({ pack, text, onDone }: { pack: Pack; text: Text; onDone: () => void }) {
  const { rec } = useRecorder(pack)
  const keys = useMemo(() => text.sentences.filter((s) => s.isKeySentence && s.keyExplanation), [text])
  const [i, setI] = useState(0)

  if (keys.length === 0)
    return (
      <div className="flex flex-col items-center gap-6">
        <Prompt>这篇课文没有重点句，我们继续吧！</Prompt>
        <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
          继续 →
        </Button>
      </div>
    )

  const s = keys[i]
  return (
    <div className="w-full max-w-[880px] mx-auto flex flex-col items-center">
      <Prompt>
        重点句 {i + 1} / {keys.length}：听一听，看看这句话怎么说
      </Prompt>
      <AnimatePresence mode="wait">
        <motion.div key={s.id} initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -60, opacity: 0 }} className="w-full">
          <KeySentence
            text={text}
            s={s}
            last={i + 1 >= keys.length}
            onNext={() => {
              rec('T2_view', null, true, { answer: s.id })
              if (i + 1 >= keys.length) onDone()
              else setI(i + 1)
            }}
          />
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
