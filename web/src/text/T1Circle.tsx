import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl, promptImage, wordById, type Pack, type Sentence, type Text, type Word } from '../lib/content'
import { play, sfx, sleep } from '../lib/audio'
import { Button, Prompt, StarBurst } from '../components/ui'
import { Icon } from '../components/Icon'
import { mascotEncourage, mascotHappy } from '../components/Mascot'
import { useRecorder, WordImage } from '../learn/common'
import { PlainToken, TOKEN_CLS, TextView } from './TextView'
import { tokensFor, type Token } from './tokens'

/** Hand-drawn-ish ellipse that "draws itself" around a found word. */
function HandCircle() {
  return (
    <svg
      className="pointer-events-none absolute overflow-visible"
      style={{ left: -6, top: -2, width: 'calc(100% + 12px)', height: 'calc(100% + 4px)' }}
      viewBox="0 0 100 60"
      preserveAspectRatio="none"
      aria-hidden
    >
      <motion.path
        d="M54 5 C80 2 97 14 96 30 C95 48 72 57 47 56 C22 55 4 46 4 29 C4 14 22 5 50 4 C62 4 70 6 74 9"
        fill="none"
        stroke="var(--coral)"
        strokeWidth={3.5}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
      />
    </svg>
  )
}

/**
 * T1 圈词 (spec 5.1, revised after product feedback — decisions.md #33).
 * Pass 1: target words glow; tap a word to hear it, tap a sentence to hear the sentence.
 * Pass 2 "看图找词": a picture / meaning is shown, the child finds that word in the text —
 * linking meaning to the written word in context. Sight words (a, the, I) are not asked.
 */
export function T1Circle({ pack, text, onDone }: { pack: Pack; text: Text; onDone: () => void }) {
  const { rec, resetTimer } = useRecorder(pack)
  const reduce = useReducedMotion()
  const [pass, setPass] = useState<1 | 2>(1)
  const [q, setQ] = useState(0)
  const [found, setFound] = useState<Set<string>>(new Set()) // token keys circled
  const [shake, setShake] = useState<Record<string, number>>({})
  const missed = useRef<Set<string>>(new Set())
  const celebrating = useRef(false) // a second tap during the 0.9 s celebration must not count again

  // One quest per distinct (non-sight) target word appearing in this text, in reading order.
  const quests = useMemo(() => {
    const ids: string[] = []
    for (const s of text.sentences)
      for (const t of tokensFor(pack, s)) {
        const w = t.wordId ? wordById(pack, t.wordId) : undefined
        if (w && !w.isSightWord && !ids.includes(w.id)) ids.push(w.id)
      }
    return ids.map((id) => wordById(pack, id)!).filter(Boolean)
  }, [pack, text])
  const quest: Word | undefined = quests[q]
  const finished = pass === 2 && q >= quests.length
  // e2e hook: the first occurrence of the current quest word (none while the found one is celebrated)
  const qaKey = useMemo(() => {
    if (pass !== 2 || !quest) return null
    for (const s of text.sentences) for (const t of tokensFor(pack, s)) if (t.core && t.wordId === quest.id) return `${s.id}:${t.i}`
    return null
  }, [pass, quest, pack, text])

  const tapInGame = async (s: Sentence, t: Token) => {
    if (!quest || finished || celebrating.current) return
    const key = `${s.id}:${t.i}`
    if (t.wordId === quest.id) {
      celebrating.current = true
      setFound((f) => new Set(f).add(key))
      sfx('good')
      mascotHappy()
      rec('T1_find', quest.id, !missed.current.has(quest.id), { answer: t.core })
      void play(assetUrl(quest.audio))
      await sleep(900)
      celebrating.current = false
      setQ((n) => n + 1)
      resetTimer()
      if (q + 1 >= quests.length) sfx('win')
    } else {
      sfx('soft')
      mascotEncourage()
      setShake((m) => ({ ...m, [key]: (m[key] ?? 0) + 1 }))
      missed.current.add(quest.id)
    }
  }

  const renderToken = (s: Sentence, t: Token) => {
    const key = `${s.id}:${t.i}`
    if (!t.core) return <PlainToken tok={t} />
    if (pass === 1) {
      if (!t.wordId) return <PlainToken tok={t} />
      const w = wordById(pack, t.wordId)
      return (
        <motion.button
          type="button"
          className={`${TOKEN_CLS} bg-sun/50 cursor-pointer`}
          animate={reduce ? {} : { boxShadow: ['0 0 0px 0px #ffd23f', '0 0 18px 4px #ffd23f', '0 0 0px 0px #ffd23f'] }}
          transition={{ duration: 1.6, repeat: Infinity }}
          whileTap={{ scale: 0.92 }}
          onClick={(e) => {
            e.stopPropagation()
            if (w) void play(assetUrl(w.audio))
          }}
        >
          {t.lead}
          <span className="font-bold">{t.core}</span>
          {t.trail}
        </motion.button>
      )
    }
    const isFound = found.has(key)
    return (
      <motion.button
        key={`${key}-${shake[key] ?? 0}`}
        type="button"
        className={`${TOKEN_CLS} cursor-pointer ${isFound ? 'bg-sun/60' : 'hover:bg-ink/5'}`}
        animate={shake[key] ? { x: [0, -8, 8, -5, 5, 0] } : isFound ? { scale: [1, 1.15, 1] } : {}}
        transition={{ duration: 0.4 }}
        data-qa-next={(qaKey === key && !isFound) || undefined}
        onClick={(e) => {
          e.stopPropagation()
          void tapInGame(s, t)
        }}
      >
        {t.lead}
        <span className={isFound ? 'font-bold' : ''}>{t.core}</span>
        {t.trail}
        {isFound && <HandCircle />}
      </motion.button>
    )
  }

  return (
    <div className="w-full max-w-[920px] mx-auto flex flex-col items-center gap-3">
      {pass === 1 ? (
        <Prompt>点一点发光的词听读音，点句子听整句</Prompt>
      ) : (
        <div className="w-full flex items-center justify-center gap-5 mb-2 min-h-[150px] relative">
          <AnimatePresence mode="wait">
            {quest ? (
              <motion.div key={quest.id} initial={{ y: -16, opacity: 0, rotate: -3 }} animate={{ y: 0, opacity: 1, rotate: 0 }} exit={{ y: 16, opacity: 0 }} className="sticker px-6 py-3 flex items-center gap-5">
                {promptImage(quest) ? <WordImage word={quest} size={110} /> : <Icon name="search" size={64} className="text-grape" />}
                <div className="flex flex-col gap-1">
                  <span className="text-ink-soft text-lg">找一找：这个词在课文里哪儿？</span>
                  <span className="text-3xl">{quest.zh}</span>
                  <span className="text-sm text-ink-soft">
                    第 {q + 1} / {quests.length} 个
                  </span>
                </div>
              </motion.div>
            ) : (
              <motion.p key="done" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="text-3xl font-display">
                全部找到啦！
              </motion.p>
            )}
          </AnimatePresence>
          <StarBurst show={finished} count={10} />
        </div>
      )}

      <TextView pack={pack} text={text} renderToken={renderToken} onSentenceTap={pass === 1 ? (s) => void play(assetUrl(s.audio)) : undefined} />

      {/* stays on screen even when the text is longer than the tablet viewport */}
      <div className="sticky bottom-0 z-20 w-full h-[84px] flex items-center justify-center bg-bg/90 backdrop-blur-sm">
        {pass === 1 && (
          <Button
            tone="grape"
            size="lg"
            data-qa-next
            onClick={() => {
              if (quests.length === 0) onDone()
              else {
                setPass(2)
                resetTimer()
              }
            }}
          >
            <span className="inline-flex items-center gap-2">
              看图找词 <Icon name="search" size={26} />
            </span>
          </Button>
        )}
        {finished && (
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            继续 →
          </Button>
        )}
      </div>
    </div>
  )
}
