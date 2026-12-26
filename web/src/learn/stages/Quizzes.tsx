import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { assetUrl, type Pack, type Word } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { hashString, mulberry32, shuffle } from '../../lib/rng'
import { useSession } from '../../lib/session'
import type { AttemptContext } from '../../lib/types'
import { JoinedWord } from '../../components/Block'
import { Button, Prompt, SpeakerButton } from '../../components/ui'
import { mascotEncourage, mascotHappy } from '../../components/Mascot'
import { AcceptStageAttempt, useOnce, useRecorder } from '../common'
import { confusablePairs, learnedWhole } from '../plan'
import { FlashCard } from './FlashCard'
import { MCQuestion, MC_ACTIVITY, MC_TYPES, type MCType, PosTag } from './MCQuestion'
import { S2Phonics } from './S2Phonics'
import { S3Blank } from './S3Blank'
import { S5Spell } from './S5Spell'

/** Progress dots: answered ones are green (right) or coral (wrong), the current one is yellow. */
function Counter({ i, n, results = [] }: { i: number; n: number; results?: boolean[] }) {
  return (
    <div className="flex gap-1.5 justify-center mb-4">
      {Array.from({ length: n }).map((_, k) => (
        <motion.span key={k} animate={{ scale: k === i ? 1.3 : 1 }} className={`w-3 h-3 rounded-full ${k < i ? (results[k] === false ? 'bg-coral' : 'bg-grass') : k === i ? 'bg-sun' : 'bg-ink/15'}`} />
      ))}
    </div>
  )
}

type QItem = { id: string; kind: 'flash' | 'mc'; wordId: string; mc: MCType; repeat: boolean }

/** 组末小测 (spec 4.8): 1 flashcard + 1 MC per word, shuffled; misses come back once at the end. */
export function GroupQuiz({ pack, words, g, onDone }: { pack: Pack; words: Word[]; g: number; onDone: () => void }) {
  const { rec } = useRecorder(pack, 'group_quiz')
  const initial = useMemo(() => {
    const rand = mulberry32(hashString(pack.unit.id + 'GQ' + g))
    const items: QItem[] = []
    words.forEach((w, i) => {
      items.push({ id: w.id + ':f', kind: 'flash', wordId: w.id, mc: 'listen_spelling', repeat: false })
      items.push({ id: w.id + ':m', kind: 'mc', wordId: w.id, mc: MC_TYPES[(i + g) % 3], repeat: false })
    })
    return shuffle(items, rand)
  }, [pack.unit.id, g, words])
  const [queue, setQueue] = useState(initial)
  const [idx, setIdx] = useState(0)
  const [results, setResults] = useState<boolean[]>([])
  const item = queue[idx]
  const word = words.find((w) => w.id === item?.wordId)
  const ids = words.map((w) => w.id)

  const next = (miss: boolean) => {
    setResults((r) => [...r, !miss])
    let q = queue
    if (miss && !item.repeat) {
      q = [...queue, { ...item, id: item.id + ':r', repeat: true }]
      setQueue(q)
    }
    if (idx + 1 >= q.length) onDone()
    else setIdx(idx + 1)
  }

  if (!item || !word) return null
  return (
    <div className="w-full flex flex-col items-center">
      <Prompt>{item.repeat ? '刚才错的词，再来一次！' : '这几个词，你记住了吗？'}</Prompt>
      <Counter i={idx} n={queue.length} results={results} />
      <AnimatePresence mode="wait">
        <motion.div key={item.id} initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -80, opacity: 0 }} className="w-full">
          {item.kind === 'flash' ? (
            <FlashCard
              word={word}
              onAnswer={(got) => {
                rec('FLASHCARD_self', word.id, got)
                next(!got)
              }}
            />
          ) : (
            <MCQuestion
              pack={pack}
              word={word}
              type={item.mc}
              preferIds={ids}
              onAnswer={(ok, answer, ms) => {
                rec(MC_ACTIVITY[item.mc], word.id, ok, { answer, responseMs: ms })
                next(!ok)
              }}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

/** S6 辨析 (spec 4.7): hear one word of a confusable pair, tap the right one. 2–3 rounds per pair. */
export function S6Discriminate({ pack, onDone }: { pack: Pack; onDone: () => void }) {
  const { rec, resetTimer } = useRecorder(pack)
  const rounds = useMemo(() => {
    const rand = mulberry32(hashString(pack.unit.id + 'S6'))
    const out: { a: Word; b: Word; target: Word; id: string }[] = []
    for (const [a, b] of confusablePairs(pack)) {
      const n = 3
      for (let r = 0; r < n; r++) {
        const target = rand() < 0.5 ? a : b
        const [l, rr] = rand() < 0.5 ? [a, b] : [b, a]
        out.push({ a: l, b: rr, target, id: `${a.id}-${b.id}-${r}` })
      }
    }
    return shuffle(out, rand)
  }, [pack])
  const [i, setI] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const [results, setResults] = useState<boolean[]>([])
  const round = rounds[i]

  useOnce(() => void play(assetUrl(rounds[0].target.audio)), 400)

  const choose = async (w: Word) => {
    if (picked) return
    setPicked(w.id)
    const ok = w.id === round.target.id
    rec('S6_discriminate', round.target.id, ok, { answer: w.text })
    setResults((r) => [...r, ok])
    if (ok) {
      sfx('good')
      mascotHappy()
    } else {
      sfx('soft')
      mascotEncourage()
      await play(assetUrl(round.target.audio))
    }
    await sleep(800)
    // after the last round the choice stays locked while the screen animates out
    if (i + 1 >= rounds.length) return onDone()
    setPicked(null)
    setI(i + 1)
    resetTimer()
    await sleep(250)
    void play(assetUrl(rounds[i + 1].target.audio))
  }

  if (!round) return null
  return (
    <div className="w-full flex flex-col items-center gap-6" data-testid="s6" data-word-id={round.target.id}>
      <Prompt>它们长得很像！听一听，点出你听到的词，注意看拼写哦</Prompt>
      <Counter i={i} n={rounds.length} results={results} />
      <SpeakerButton url={assetUrl(round.target.audio)} size={96} />
      <div className="flex gap-8 flex-wrap justify-center">
        {[round.a, round.b].map((w) => {
          const state = !picked ? 'idle' : w.id === round.target.id ? 'right' : picked === w.id ? 'wrong' : 'idle'
          return (
            <motion.button
              key={round.id + w.id}
              type="button"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={state === 'wrong' ? { x: [0, -10, 10, -6, 6, 0], scale: 1, opacity: 1 } : state === 'right' ? { scale: [1, 1.1, 1], opacity: 1 } : { scale: 1, opacity: 1 }}
              whileTap={{ scale: 0.95 }}
              data-option={w.id}
              data-qa-next={(!picked && w.id === round.target.id) || undefined}
              onClick={() => choose(w)}
              className={`sticker px-12 py-10 min-w-[260px] flex flex-col items-center gap-3 ${state === 'right' ? '!bg-[#E6F8DD]' : ''}`}
            >
              {w.image && <img src={assetUrl(w.image)} alt="" className="w-[110px] h-[110px]" draggable={false} />}
              <JoinedWord word={w} size="lg" />
              <span className="text-2xl text-ink-soft flex items-baseline gap-2"><PosTag pos={w.pos} />{w.zh}</span>
            </motion.button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * 缩短版重新学习 (spec 7.5): stages from config.relearnStages (default S2 → S3 ×1 → S5).
 * Used after review misses (context 'relearn') and unit-quiz misses (context 'unit_quiz').
 */
export function Relearn({ pack, word, context, onDone, initialStage = 0, onStage, acceptAttempt }: {
  pack: Pack
  word: Word
  context: AttemptContext
  onDone: () => void
  initialStage?: number
  onStage?: (stage: number) => void
  acceptAttempt?: () => boolean
}) {
  // sight words are relearned as a whole word: only the spelling stage applies
  const stages = useSession((s) => s.config.relearnStages).filter((s) => s === 'S5' || !learnedWhole(word))
  const [i, setI] = useState(Math.min(initialStage, stages.length - 1))
  const next = () => {
    if (i + 1 >= stages.length) return onDone()
    onStage?.(i + 1)
    setI(i + 1)
  }
  const stage = stages[i]
  return (
    <div className="w-full flex flex-col items-center">
      <div className="mb-2 rounded-full bg-sun/40 px-4 py-1 font-display text-lg" data-stage={`relearn-${stage}`}>再学一次：{word.text}</div>
      <AnimatePresence mode="wait">
        <motion.div key={stage + i} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="w-full">
          <AcceptStageAttempt.Provider value={acceptAttempt}>
            {stage === 'S2' && <S2Phonics pack={pack} word={word} onDone={next} context={context} />}
            {stage === 'S3' && <S3Blank pack={pack} word={word} round={1} onDone={next} context={context} />}
            {stage === 'S5' && <S5Spell pack={pack} word={word} onDone={next} context={context} />}
          </AcceptStageAttempt.Provider>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

/** 单元综合小测 (spec 4.9): 1 MC per unit word, shuffled; a miss triggers an immediate short relearn. */
export function UnitQuiz({ pack, onDone }: { pack: Pack; onDone: () => void }) {
  const { rec } = useRecorder(pack, 'unit_quiz')
  const items = useMemo(() => {
    const rand = mulberry32(hashString(pack.unit.id + 'UQ'))
    return shuffle(pack.words, rand).map((w, i) => ({ w, mc: MC_TYPES[(i + 1) % 3] }))
  }, [pack])
  const [i, setI] = useState(0)
  const [relearn, setRelearn] = useState<Word | null>(null)
  const [results, setResults] = useState<boolean[]>([])
  const advance = () => (i + 1 >= items.length ? onDone() : setI(i + 1))
  const item = items[i]

  if (relearn) {
    return (
      <Relearn
        pack={pack}
        word={relearn}
        context="unit_quiz"
        onDone={() => {
          setRelearn(null)
          advance()
        }}
      />
    )
  }
  return (
    <div className="w-full flex flex-col items-center">
      <Prompt>单元大挑战：这些词你还记得吗？</Prompt>
      <Counter i={i} n={items.length} results={results} />
      <AnimatePresence mode="wait">
        <motion.div key={item.w.id} initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -80, opacity: 0 }} className="w-full">
          <MCQuestion
            pack={pack}
            word={item.w}
            type={item.mc}
            preferIds={pack.words.map((w) => w.id)}
            onAnswer={(ok, answer, ms) => {
              rec(MC_ACTIVITY[item.mc], item.w.id, ok, { answer, responseMs: ms })
              setResults((r) => [...r, ok])
              if (ok) advance()
              else setRelearn(item.w)
            }}
          />
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

export function StageButtonNext({ onClick }: { onClick: () => void }) {
  return (
    <Button tone="grass" size="lg" onClick={onClick}>
      继续 →
    </Button>
  )
}
