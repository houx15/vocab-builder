import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { useSession } from '../../lib/session'
import { hashString, mulberry32, shuffle } from '../../lib/rng'
import { JoinedWord, PhonicsBlock } from '../../components/Block'
import { DndArea, DragTile, DropSlot } from '../../components/Dnd'
import { Button, Prompt, SpeakerButton, StarBurst } from '../../components/ui'
import { mascotEncourage, mascotHappy } from '../../components/Mascot'
import { WordImage, useOnce, useRecorder, type StageProps } from '../common'

/** S4 拼接 (spec 4.5): put the shuffled blocks (+ distractors) back in order. */
export function S4Assemble({ pack, word, onDone, context = 'learn' }: StageProps) {
  const { rec } = useRecorder(pack, context)
  const cfg = useSession((s) => s.config)
  const audio = assetUrl(word.audio)

  const pool = useMemo(() => {
    const rand = mulberry32(hashString(word.id + 'S4'))
    const answers = word.phonics.map((b) => b.grapheme)
    const extraCandidates = shuffle(
      Object.values(word.blockAlternatives)
        .flat()
        .filter((g) => !answers.includes(g)),
      rand,
    ).slice(0, cfg.assembleExtraBlocks)
    return shuffle([...answers, ...extraCandidates], rand).map((g, k) => ({ g, k }))
  }, [word, cfg.assembleExtraBlocks])

  const [filled, setFilled] = useState<(number | undefined)[]>(() => word.phonics.map(() => undefined))
  const [shake, setShake] = useState<Record<number, number>>({})
  const [alive, setAlive] = useState(false)
  const errors = useRef<{ slot: number; placed: string }[]>([])

  useOnce(() => void play(audio), 400)

  const used = new Set(filled.filter((x) => x !== undefined))
  const nextEmpty = filled.findIndex((x) => x === undefined)
  // e2e hook: one unused tile for the next empty slot
  const qaKey = nextEmpty < 0 ? null : (pool.find((p) => !used.has(p.k) && p.g === word.phonics[nextEmpty].grapheme)?.k ?? null)

  const attempt = async (poolKey: number, slot: number) => {
    if (slot < 0 || filled[slot] !== undefined || alive) return
    const item = pool.find((p) => p.k === poolKey)!
    if (item.g === word.phonics[slot].grapheme) {
      sfx('pop')
      const next = filled.slice()
      next[slot] = poolKey
      setFilled(next)
      if (next.every((x) => x !== undefined)) {
        const e = errors.current
        rec('S4_assemble', word.id, e.length === 0, {
          errorBlockIndex: e[0]?.slot ?? null,
          errorGrapheme: e[0] ? word.phonics[e[0].slot].grapheme : null,
          answer: e.map((x) => `${x.slot}:${x.placed}`).join(',') || null,
        })
        await sleep(350)
        setAlive(true)
        mascotHappy()
        sfx('good')
        await play(audio)
      }
    } else {
      errors.current.push({ slot, placed: item.g })
      sfx('soft')
      mascotEncourage()
      setShake((s) => ({ ...s, [poolKey]: Date.now() }))
    }
  }

  return (
    <div className="flex flex-col items-center gap-5 w-full">
      <Prompt>把拼读块按顺序排好，拼出这个词</Prompt>
      <DndArea className="w-full flex flex-col items-center gap-8">
        <div className="sticker w-full max-w-[800px] px-6 py-8 flex flex-col items-center gap-6 relative min-h-[300px] justify-center">
          <div className="flex items-center gap-6">
            {!word.imageless && <WordImage word={word} size={110} />}
            <div className="text-2xl">{word.zh}</div>
            <SpeakerButton url={audio} />
          </div>
          <AnimatePresence mode="wait">
            {alive ? (
              <motion.div key="alive" initial={{ scale: 0.5, rotate: -8 }} animate={{ scale: [0.5, 1.25, 1], rotate: [-8, 6, 0] }} transition={{ duration: 0.7 }} className="py-2">
                <JoinedWord word={word} size="xl" />
              </motion.div>
            ) : (
              <motion.div key="slots" exit={{ scale: 0.6, opacity: 0 }} className="flex gap-3 flex-wrap justify-center">
                {word.phonics.map((b, i) => (
                  <DropSlot key={i} id={String(i)} active={i === nextEmpty} className="min-w-[80px] h-[100px] rounded-[24px] border-[3px] border-dashed border-ink/35 bg-bg-deep flex items-center justify-center">
                    {filled[i] !== undefined && (
                      <motion.div initial={{ scale: 1.3 }} animate={{ scale: 1 }}>
                        <PhonicsBlock block={b} size="lg" />
                      </motion.div>
                    )}
                  </DropSlot>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
          <StarBurst show={alive} count={14} />
        </div>
        <div className="flex gap-5 flex-wrap justify-center min-h-[100px]">
          {!alive &&
            pool.map((p) =>
              used.has(p.k) ? (
                <div key={p.k} className="min-w-[76px] h-[92px]" />
              ) : (
                <motion.div key={`${p.k}-${shake[p.k] ?? 0}`} initial={{ y: -20, opacity: 0 }} animate={shake[p.k] ? { x: [0, -10, 10, -6, 6, 0], y: 0, opacity: 1 } : { y: 0, opacity: 1 }} transition={{ duration: 0.4, delay: shake[p.k] ? 0 : p.k * 0.05 }}>
                  <DragTile qaNext={qaKey === p.k} onDrop={(slot) => attempt(p.k, slot === null ? -1 : Number(slot))} onTap={() => attempt(p.k, nextEmpty)}>
                    <PhonicsBlock block={{ grapheme: p.g, type: 'consonant' }} size="lg" className="!bg-white !text-ink pointer-events-none" />
                  </DragTile>
                </motion.div>
              ),
            )}
        </div>
      </DndArea>
      <div className="h-[72px]">
        {alive && (
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            下一个 →
          </Button>
        )}
      </div>
    </div>
  )
}
