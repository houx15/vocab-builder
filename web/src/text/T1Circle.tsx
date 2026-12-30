import { motion, useReducedMotion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl, type Sentence, promptImage, wordById, type Pack, type Text, type Word } from '../lib/content'
import { play, sfx } from '../lib/audio'
import { Button, Prompt, StarBurst } from '../components/ui'
import { Icon } from '../components/Icon'
import { mascotHappy } from '../components/Mascot'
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

/** Listen first. Then find distinct words in any order, with optional individual hints. */
export function T1Circle({ pack, text, onDone }: { pack: Pack; text: Text; onDone: () => void }) {
  const { rec, resetTimer } = useRecorder(pack)
  const reduce = useReducedMotion()
  const [pass, setPass] = useState<1 | 2>(1)
  const [found, setFound] = useState<Set<string>>(new Set())
  const scored = useRef(new Set<string>())
  const helped = useRef(new Set<string>())
  const [clue, setClue] = useState<Word>()
  // One quest per distinct (non-sight) target word appearing in this text, in reading order.
  const quests = useMemo(() => {
    const ids: string[] = []
    for (const s of text.sentences)
      for (const t of tokensFor(pack, s)) {
        const w = t.wordId ? wordById(pack, t.wordId) : undefined
        if (w && !w.isSightWord && !/^(a|an|the|i)$/i.test(w.text) && !ids.includes(w.id)) ids.push(w.id)
      }
    return ids.map((id) => wordById(pack, id)!).filter(Boolean)
  }, [pack, text])
  const quest = quests.find(w => !found.has(w.id))
  const finished = pass === 2 && !quest
  // e2e hook: the first occurrence of the current quest word
  const qaKey = useMemo(() => {
    if (pass !== 2 || !quest) return null
    for (const s of text.sentences) for (const t of tokensFor(pack, s)) if (t.core && t.wordId === quest.id) return `${s.id}:${t.i}`
    return null
  }, [pass, quest, pack, text])

  const tapInGame = (t: Token) => {
    const word = quests.find(w => w.id === t.wordId)
    if (!word) return sfx('soft')
    setClue(word)
    void play(assetUrl(word.audio))
    if (scored.current.has(word.id)) return
    scored.current.add(word.id)
    setFound(new Set(scored.current))
    mascotHappy()
    const hint = helped.current.has(word.id)
    rec('T1_find', word.id, !hint, { answer: t.core, hintsUsed: Number(hint) })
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
    const isFound = t.wordId && found.has(t.wordId)
    return (
      <motion.button
        key={key}
        type="button"
        className={`${TOKEN_CLS} cursor-pointer ${isFound ? 'bg-sun/60' : 'hover:bg-ink/5'}`}
        animate={!reduce && isFound ? { scale: [1, 1.15, 1] } : {}}
        transition={{ duration: 0.4 }}
        data-qa-next={(qaKey === key && !isFound) || undefined}
        onClick={(e) => {
          e.stopPropagation()
          tapInGame(t)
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
        <div className="relative w-full flex flex-wrap items-center justify-center gap-3 shrink-0 bg-bg py-1 sticky top-0 z-10">
          <strong role="status" className="font-display text-xl">
            {finished ? '全部找到啦！' : `还要找 ${quests.length - found.size} 个词`}
          </strong>
          {quest && <Button tone="white" onClick={() => {
            helped.current.add(quest.id)
            setClue(quest)
          }}><Icon name="search" size={20} />提示</Button>}
          {clue && <div className="flex min-w-0 items-center gap-3 rounded-2xl bg-white px-4 py-1 text-xl max-w-full">
            {promptImage(clue) && <WordImage word={clue} size={56} />}
            {found.has(clue.id) && <b className="font-word break-words min-w-0">{clue.text}</b>}
            <span className="min-w-0 break-words">{clue.zh}</span>
          </div>}
          <StarBurst show={finished} count={10} />
        </div>
      )}

      <TextView pack={pack} text={text} renderToken={renderToken} onSentenceTap={pass === 1 ? (s) => void play(assetUrl(s.audio)) : undefined} />

      {/* stays on screen even when the text is longer than the tablet viewport */}
      {pass === 2 && <div aria-label="已找到" className="flex gap-2 overflow-x-auto shrink-0 w-full py-1">
        {[...found].reverse().map(id => <button key={id} type="button"
          className="shrink-0 px-4 rounded-full min-h-11 bg-grass/15 font-word text-xl"
          onClick={() => {
            const w = wordById(pack, id)!
            setClue(w)
            void play(assetUrl(w.audio))
          }}>{wordById(pack, id)?.text}</button>)}
      </div>}
      {(pass === 1 || finished) && <div className="sticky bottom-0 z-20 w-full h-[84px] flex items-center justify-center bg-bg/90 backdrop-blur-sm">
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
              {quests.length ? '找一找' : '继续'} <Icon name="search" size={26} />
            </span>
          </Button>
        )}
        {finished && (
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            继续 →
          </Button>
        )}
      </div>}
    </div>
  )
}
