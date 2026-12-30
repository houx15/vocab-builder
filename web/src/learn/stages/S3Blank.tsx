import { motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl, promptImage } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { useSession } from '../../lib/session'
import { hashString, mulberry32, shuffle } from '../../lib/rng'
import { PhonicsBlock } from '../../components/Block'
import { DndArea, DragTile, DropSlot } from '../../components/Dnd'
import { Button, Prompt, SpeakerButton, StarBurst } from '../../components/ui'
import { mascotEncourage, mascotHappy } from '../../components/Mascot'
import { WordImage, useOnce, useRecorder, type StageProps } from '../common'
import { candidatesFor, chooseBlanks } from '../blanks'
import { SlotHint, helpAfter, sayBlock, spellBlock } from '../blockHints'

/** S3 局部挖空 (spec 4.4). Round r blanks r blocks. */
export function S3Blank({ pack, word, onDone, round, context = 'learn' }: StageProps & { round: number }) {
  const { rec } = useRecorder(pack, context)
  const cfg = useSession((s) => s.config)
  const stats = useSession((s) => s.errorStats)
  const audio = assetUrl(word.audio)

  const { blanks, pool } = useMemo(() => {
    const rand = mulberry32(hashString(word.id + round))
    const blanks = chooseBlanks(word, round, stats, cfg)
    const all = new Set<string>()
    for (const i of blanks) for (const c of candidatesFor(word, i, rand)) all.add(c)
    // keep the pool to at most 4 + extra blanks so it stays readable
    const answers = blanks.map((i) => word.phonics[i].grapheme)
    const extras = shuffle([...all].filter((c) => c.trim() && !answers.includes(c)), rand).slice(0, Math.max(2, 4 - blanks.length + 1))
    return { blanks, pool: shuffle([...answers, ...extras], rand).map((g, k) => ({ g, k })) }
    // stats intentionally read once per word/round
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.id, round])

  const [filled, setFilled] = useState<Record<number, number>>({}) // block index -> pool key
  const [shakeKey, setShakeKey] = useState<Record<number, number>>({})
  const [misses, setMisses] = useState<Record<number, number>>({}) // block index -> wrong tries
  const [spelling, setSpelling] = useState<{ slot: number; step: number } | null>(null)
  const [done, setDone] = useState(false)
  const busy = useRef(false) // a hint or a spelling-out is playing
  const [hinting, setHinting] = useState(false) // the sound hint is playing (e2e: nothing to tap yet)
  const firstTried = useRef<Set<number>>(new Set())

  useOnce(() => void play(audio), 400)

  const used = new Set(Object.values(filled))
  const nextEmpty = blanks.find((i) => filled[i] === undefined)
  // tapping (no drag): the block goes to the empty blank it fits; a wrong block counts against the first empty one
  // e2e hook: one unused pool tile whose grapheme fits an empty blank
  const emptyGraphemes = new Set(blanks.filter((i) => filled[i] === undefined).map((i) => word.phonics[i].grapheme))
  const qaKey = done || spelling || hinting ? null : (pool.find((p) => !used.has(p.k) && emptyGraphemes.has(p.g))?.k ?? null)
  const tapTarget = (g: string) => blanks.find((i) => filled[i] === undefined && word.phonics[i].grapheme === g) ?? nextEmpty

  // 2nd miss on a blank: its right tile shines
  const shineSlot = blanks.find((i) => filled[i] === undefined && helpAfter(misses[i] ?? 0) === 'shine')
  const glowKey = shineSlot === undefined ? null : (pool.find((p) => p.g === word.phonics[shineSlot].grapheme && !used.has(p.k))?.k ?? null)

  const attempt = async (poolKey: number, slot: number | undefined) => {
    if (slot === undefined || filled[slot] !== undefined || done || busy.current) return
    const item = pool.find((p) => p.k === poolKey)!
    const answer = word.phonics[slot].grapheme
    const first = !firstTried.current.has(slot)
    firstTried.current.add(slot)
    if (item.g === answer) {
      if (first) rec('S3_blank', word.id, true, { errorBlockIndex: null, answer: item.g })
      sfx('pop')
      const next = { ...filled, [slot]: poolKey }
      setFilled(next)
      if (misses[slot]) {
        // after a mistake: say its letters, then its sound (e, e → /iː/)
        busy.current = true
        await sleep(250)
        await spellBlock(pack, word.phonics[slot], (step) => setSpelling({ slot, step }))
        setSpelling(null)
        busy.current = false
      }
      if (blanks.every((i) => next[i] !== undefined)) {
        setDone(true)
        mascotHappy()
        sfx('good')
        await sleep(300)
        await play(audio)
      }
    } else {
      if (first) rec('S3_blank', word.id, false, { errorBlockIndex: slot, errorGrapheme: answer, answer: item.g })
      sfx('soft')
      mascotEncourage()
      setShakeKey((s) => ({ ...s, [poolKey]: Date.now() }))
      // 1st miss: the blank shows and plays its sound; 2nd: its tile also shines (no answer given away at once)
      setMisses((m) => ({ ...m, [slot]: (m[slot] ?? 0) + 1 }))
      busy.current = true
      setHinting(true)
      await sleep(350)
      await sayBlock(pack, word.phonics[slot])
      setHinting(false)
      busy.current = false
    }
  }

  return (
    <div className="flex flex-col items-center gap-5 w-full">
      <Prompt>听一听，把缺的拼读块拖进空格里{round > 1 ? '（这次有 ' + blanks.length + ' 个空）' : ''}</Prompt>
      <DndArea className="w-full flex flex-col items-center gap-8">
        <div className="sticker w-full max-w-[760px] px-6 py-8 flex flex-col items-center gap-5 relative">
          <div className="flex items-center gap-6">
            {!word.imageless && promptImage(word) && <WordImage word={word} size={120} />}
            <div className="text-2xl">{word.zh}</div>
            <SpeakerButton url={audio} />
          </div>
          <motion.div className="flex items-end gap-3 flex-wrap justify-center" animate={done ? { scale: [1, 1.1, 1] } : {}}>
            {word.phonics.map((b, i) =>
              !b.grapheme.trim() ? <span key={i} className="w-4" /> : blanks.includes(i) ? (
                <div key={i} className="flex flex-col items-center gap-1">
                <DropSlot
                  id={String(i)}
                  className={`min-w-[96px] h-[120px] rounded-[28px] border-[3px] border-dashed bg-bg-deep flex items-center justify-center ${
                    shineSlot === i ? 'border-sun shadow-[0_0_18px_#ffd23f]' : 'border-ink/40'
                  }`}
                >
                  {filled[i] !== undefined ? (
                    <motion.div initial={{ scale: 1.4 }} animate={{ scale: 1 }}>
                      <PhonicsBlock block={b} size="xl" highlight={done || spelling?.slot === i} />
                    </motion.div>
                  ) : (
                    <motion.span animate={{ opacity: [0.3, 0.8, 0.3] }} transition={{ repeat: Infinity, duration: 1.6 }} className="text-5xl text-ink/30">
                      ?
                    </motion.span>
                  )}
                </DropSlot>
                <SlotHint block={b} help={filled[i] === undefined ? helpAfter(misses[i] ?? 0) : null} step={spelling?.slot === i ? spelling.step : null} />
                </div>
              ) : (
                <div key={i} className="flex flex-col items-center gap-1">
                  <PhonicsBlock block={b} size="xl" highlight={done} />
                  <div className="h-8" />
                </div>
              ),
            )}
          </motion.div>
          <StarBurst show={done} />
        </div>
        <div className="flex gap-5 flex-wrap justify-center min-h-[110px]">
          {pool.map((p) =>
            used.has(p.k) ? (
              <div key={p.k} className="min-w-[76px] h-[92px]" />
            ) : (
              <motion.div key={`${p.k}-${shakeKey[p.k] ?? 0}`} animate={shakeKey[p.k] ? { x: [0, -10, 10, -6, 6, 0] } : {}} transition={{ duration: 0.4 }}>
                <DragTile glow={glowKey === p.k} disabled={done} qaNext={qaKey === p.k} onDrop={(slot) => attempt(p.k, slot === null ? undefined : Number(slot))} onTap={() => attempt(p.k, tapTarget(p.g))}>
                  <PhonicsBlock block={{ grapheme: p.g, type: 'consonant' }} size="lg" className="!bg-white !text-ink pointer-events-none" />
                </DragTile>
              </motion.div>
            ),
          )}
        </div>
      </DndArea>
      <div className="h-[72px]">
        {done && (
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            下一个 →
          </Button>
        )}
      </div>
    </div>
  )
}
