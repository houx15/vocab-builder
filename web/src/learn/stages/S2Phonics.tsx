import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl, phonemeUrl } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { BLOCK_LABEL, MorphemeBar, PhonicsBlock } from '../../components/Block'
import { Button, Prompt, SpeakerButton } from '../../components/ui'
import { mascotEncourage, mascotHappy } from '../../components/Mascot'
import { useOnce, useRecorder, type StageProps } from '../common'
import { shuffle } from '../../lib/rng'

type Phase = 'split' | 'demo' | 'explore' | 'check' | 'done'

/** S2 拼读拆分 (spec 4.3). */
export function S2Phonics({ pack, word, onDone, context = 'learn' }: StageProps) {
  const { rec, resetTimer } = useRecorder(pack, context)
  const [phase, setPhase] = useState<Phase>('split')
  const [lit, setLit] = useState<number | null>(null)
  const [wrongIdx, setWrongIdx] = useState<{ i: number; n: number } | null>(null)
  const [hintIdx, setHintIdx] = useState<number | null>(null)
  const [checkNo, setCheckNo] = useState(0)
  const firstTry = useRef(true)
  const cancelled = useRef(false)

  const blocks = word.phonics
  const wordAudio = assetUrl(word.audio)

  // Blocks that can be asked in "听音点块": have a sound, and that sound is unique in the word.
  const checks = useMemo(() => {
    const eligible = blocks
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => b.phoneme && blocks.filter((x) => x.phoneme === b.phoneme).length === 1)
      .map(({ i }) => i)
    return shuffle(eligible).slice(0, blocks.length === 1 ? 1 : 2)
  }, [blocks])

  const playBlock = async (i: number) => {
    const url = phonemeUrl(pack, blocks[i].phoneme)
    setLit(i)
    if (url) await play(url)
    else await sleep(500)
    setLit(null)
  }

  useOnce(() => {
    const run = async () => {
      await sleep(700)
      setPhase('demo')
      await sleep(500)
      for (let i = 0; i < blocks.length && !cancelled.current; i++) {
        await playBlock(i)
        await sleep(250)
      }
      if (cancelled.current) return
      setLit(-1)
      await play(wordAudio)
      setLit(null)
      setPhase('explore')
    }
    void run()
    return () => {
      cancelled.current = true
    }
  })

  const askCheck = async (n: number) => {
    firstTry.current = true
    resetTimer()
    const i = checks[n]
    const url = phonemeUrl(pack, blocks[i].phoneme)
    if (url) await play(url)
  }

  const startChecks = async () => {
    if (checks.length === 0) {
      setPhase('done')
      return
    }
    setPhase('check')
    setCheckNo(0)
    await sleep(300)
    await askCheck(0)
  }

  const onTapBlock = async (i: number) => {
    if (phase === 'explore' || phase === 'done') {
      await playBlock(i)
      return
    }
    if (phase !== 'check') return
    const target = checks[checkNo]
    if (i === target) {
      if (firstTry.current) rec('S2_tap', word.id, true)
      sfx('good')
      mascotHappy()
      setHintIdx(null)
      setLit(i)
      await sleep(600)
      setLit(null)
      if (checkNo + 1 < checks.length) {
        setCheckNo(checkNo + 1)
        await sleep(300)
        await askCheck(checkNo + 1)
      } else {
        await play(wordAudio)
        setPhase('done')
      }
    } else {
      if (firstTry.current) rec('S2_tap', word.id, false, { errorBlockIndex: target, errorGrapheme: blocks[target].grapheme, answer: blocks[i].grapheme })
      firstTry.current = false
      sfx('soft')
      mascotEncourage()
      setWrongIdx({ i, n: Date.now() })
      setHintIdx(target)
      await sleep(900)
      setHintIdx(null)
      const url = phonemeUrl(pack, blocks[target].phoneme)
      if (url) await play(url)
    }
  }

  return (
    <div className="flex flex-col items-center gap-6 w-full">
      <Prompt>
        {phase === 'check' ? '听一听，点出这个声音的拼读块' : phase === 'split' || phase === 'demo' ? '看，单词裂开了！' : '点一点每个拼读块，听听它的声音'}
      </Prompt>
      <div className="sticker w-full max-w-[760px] px-6 py-10 flex flex-col items-center relative">
        <div className="flex items-end justify-center flex-wrap">
          {blocks.map((b, i) => (
            <motion.div
              key={i}
              className="flex flex-col items-center gap-2"
              initial={{ marginLeft: 0, marginRight: 0 }}
              animate={{ marginLeft: phase === 'split' ? 0 : 9, marginRight: phase === 'split' ? 0 : 9 }}
              transition={{ type: 'spring', stiffness: 140, damping: 12 }}
            >
              <motion.div
                key={wrongIdx?.i === i ? wrongIdx.n : 'k'}
                animate={wrongIdx?.i === i ? { x: [0, -10, 10, -6, 6, 0] } : hintIdx === i ? { scale: [1, 1.15, 1, 1.15, 1] } : {}}
                transition={{ duration: hintIdx === i ? 0.8 : 0.4 }}
              >
                <PhonicsBlock block={b} size="xl" highlight={lit === i || lit === -1} onClick={phase === 'split' || phase === 'demo' ? undefined : () => onTapBlock(i)} />
              </motion.div>
              <span className="text-lg text-ink-soft font-word h-7">{phase !== 'split' && b.phoneme ? `/${b.phoneme}/` : phase !== 'split' ? '🤫' : ''}</span>
            </motion.div>
          ))}
        </div>
        <MorphemeBar word={word} />
        <AnimatePresence>
          {word.isException && phase !== 'split' && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-5 rounded-2xl bg-[#FFF3C4] border-2 border-dashed border-[var(--block-irregular)] px-5 py-2 text-xl">
              ⭐ 特别的词：{word.irregularBlockIndexes.map((i) => `“${blocks[i].grapheme}”`).join('、')} 这里不按规则读，要特别记住哦！
            </motion.div>
          )}
        </AnimatePresence>
        <div className="mt-5 flex flex-wrap justify-center gap-2 text-sm text-ink-soft">
          {[...new Set(blocks.map((b) => b.type))].map((t) => (
            <span key={t} className="rounded-full bg-bg-deep px-3 py-1">
              {BLOCK_LABEL[t]}
            </span>
          ))}
        </div>
        <div className="absolute top-4 right-4">
          <SpeakerButton url={wordAudio} size={56} />
        </div>
      </div>
      <div className="h-[72px] flex items-center gap-4">
        {phase === 'explore' && (
          <Button tone="sun" size="lg" onClick={startChecks}>
            小检查 👂
          </Button>
        )}
        {phase === 'check' && (
          <Button tone="white" onClick={() => askCheck(checkNo)}>
            🔁 再听一次
          </Button>
        )}
        {phase === 'done' && (
          <Button tone="grass" size="lg" onClick={onDone}>
            下一个 →
          </Button>
        )}
      </div>
    </div>
  )
}
