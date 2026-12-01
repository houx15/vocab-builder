import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { assetUrl, phonemeUrl, type Block, type Word } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { BLOCK_COLOR, MorphemeBar, PhonicsBlock } from '../../components/Block'
import { Button, Prompt, SpeakerButton, StarBurst } from '../../components/ui'
import { Icon } from '../../components/Icon'
import { mascotHappy } from '../../components/Mascot'
import { WordImage, useOnce, useRecorder, type StageProps } from '../common'

type Chunk = Word['readingChunks'][number]
type Phase = 'demo' | 'yourTurn' | 'done'

/** One tappable element of the read-through: a sound, a chunk, or the whole word. */
interface Beat {
  id: string
  kind: 'block' | 'chunk' | 'word'
  chunk: number
  block?: number
}

function chunksOf(word: Word): Chunk[] {
  if (word.readingChunks.length > 0) return word.readingChunks
  return [{ text: word.text, ipa: word.ipa, blocks: word.phonics, atomic: false, audio: null }]
}

/** Order of the read-through: j-u-m-p → jump, ing → jumping. */
function beatsOf(chunks: Chunk[]): Beat[] {
  const beats: Beat[] = []
  chunks.forEach((c, ci) => {
    if (!c.atomic && c.blocks.length > 1) c.blocks.forEach((_, bi) => beats.push({ id: `c${ci}b${bi}`, kind: 'block', chunk: ci, block: bi }))
    beats.push({ id: `c${ci}`, kind: 'chunk', chunk: ci })
  })
  if (chunks.length > 1) beats.push({ id: 'w', kind: 'word', chunk: -1 })
  return beats
}

/** A bouncing hand under the next thing to tap ("your turn" is otherwise easy to miss). */
function TapHand({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <motion.span
      aria-hidden
      data-qa-hand
      className="pointer-events-none absolute left-1/2 top-full -translate-x-1/2 text-5xl select-none z-10"
      animate={{ y: [4, -6, 4] }}
      transition={{ repeat: Infinity, duration: 0.9 }}
    >
      👆
    </motion.span>
  )
}

/** With nothing tapped for this long, the next beat flashes and plays as a hint (and again after each wait). */
const IDLE_HINT_MS = 5000

function ColoredText({ blocks, className = '' }: { blocks: Pick<Block, 'grapheme' | 'type'>[]; className?: string }) {
  return (
    <span className={`font-word font-bold ${className}`}>
      {blocks.map((b, i) => (
        <span key={i} style={{ color: b.type === 'magic_e' || b.type === 'silent' ? 'var(--ink-soft)' : BLOCK_COLOR[b.type] }}>
          {b.grapheme}
        </span>
      ))}
    </span>
  )
}

/**
 * S2 拆分朗读 (spec 4.3, revised after product feedback — see decisions.md #29):
 * the word splits into reading chunks (jump | ing); each chunk is blended from its
 * sounds (j-u-m-p → jump); atomic chunks like "ing" are read as one unit; then the
 * whole word. Then the child taps through the same sequence. Not scored.
 */
export function S2Phonics({ pack, word, onDone, context = 'learn' }: StageProps) {
  const { rec } = useRecorder(pack, context)
  const chunks = useMemo(() => chunksOf(word), [word])
  const beats = useMemo(() => beatsOf(chunks), [chunks])
  const wordAudio = assetUrl(word.audio)
  const [phase, setPhase] = useState<Phase>('demo')
  const [split, setSplit] = useState(false) // word → chunks
  const [expanded, setExpanded] = useState<Set<number>>(new Set()) // chunks shown as their blocks
  const [lit, setLit] = useState<string | null>(null)
  const [next, setNext] = useState(0) // next expected beat in "your turn"
  const cancelled = useRef(false)
  const advancing = useRef(false) // the expected beat is playing: a second tap must not count twice
  const busy = useRef(false) // a beat (demo, tapped or hinted) is playing
  const multi = chunks.length > 1

  const chunkAudio = (ci: number) => {
    const c = chunks[ci]
    return c.audio ? assetUrl(c.audio) : chunks.length === 1 ? wordAudio : null
  }

  const playBeat = async (b: Beat) => {
    busy.current = true
    setLit(b.id)
    if (b.kind === 'block') {
      const blk = chunks[b.chunk].blocks[b.block!]
      const url = blk.phoneme ? phonemeUrl(pack, blk.phoneme) : null
      if (url) await play(url)
      else await sleep(450)
    } else if (b.kind === 'chunk') {
      const url = chunkAudio(b.chunk)
      if (url) await play(url)
      else await sleep(450)
    } else await play(wordAudio)
    setLit(null)
    busy.current = false
  }

  const startTurn = () => {
    setPhase('yourTurn')
    setSplit(multi)
    setExpanded(new Set(chunks.map((_, i) => i).filter((i) => !chunks[i].atomic && chunks[i].blocks.length > 1)))
    setNext(0)
  }

  useOnce(() => {
    const run = async () => {
      await sleep(400)
      if (cancelled.current) return
      await play(wordAudio)
      await sleep(300)
      if (multi) {
        setSplit(true)
        await sleep(700)
      }
      for (const b of beats) {
        if (cancelled.current) return
        if (b.kind === 'block' && b.block === 0) {
          setExpanded((s) => new Set(s).add(b.chunk))
          await sleep(500)
        }
        if (b.kind === 'chunk') {
          // blocks merge back into the chunk before it is read as a whole
          setExpanded((s) => {
            const n = new Set(s)
            n.delete(b.chunk)
            return n
          })
          await sleep(350)
        }
        if (b.kind === 'word') {
          setSplit(false)
          await sleep(500)
        }
        await playBeat(b)
        await sleep(b.kind === 'block' ? 150 : 350)
      }
      if (!cancelled.current) startTurn()
    }
    void run()
    return () => {
      cancelled.current = true
    }
  })

  const tap = async (id: string) => {
    if (phase === 'demo') return
    const b = beats.find((x) => x.id === id)
    if (!b) return
    if (phase === 'yourTurn' && beats[next]?.id === id) {
      if (advancing.current) return
      advancing.current = true
      sfx('pop')
      if (b.kind === 'chunk') {
        setExpanded((s) => {
          const n = new Set(s)
          n.delete(b.chunk)
          return n
        })
      }
      if (b.kind === 'word') setSplit(false)
      await playBeat(b)
      // after the last sound of a chunk the blocks merge back, so the chunk itself can be read (j-u-m-p → jump)
      if (b.kind === 'block' && b.block === chunks[b.chunk].blocks.length - 1) {
        setExpanded((s) => {
          const n = new Set(s)
          n.delete(b.chunk)
          return n
        })
      }
      advancing.current = false
      if (next + 1 >= beats.length) {
        rec('S2_tap', word.id, true)
        mascotHappy()
        sfx('good')
        setPhase('done')
      } else setNext(next + 1)
    } else await playBeat(b)
  }

  const expected = phase === 'yourTurn' ? beats[next]?.id : null
  useEffect(() => {
    if (phase !== 'yourTurn') return
    const b = beats[next]
    if (!b) return
    const t = setInterval(() => {
      if (!busy.current && !advancing.current) void playBeat(b)
    }, IDLE_HINT_MS)
    return () => clearInterval(t)
    // playBeat only reads stable data for this word
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, next, beats])
  // e2e hook: the expected beat, once the previous beat's sound has finished
  const qa = (id: string) => (expected === id && lit === null) || undefined
  const pulse = (id: string) => (expected === id ? { scale: [1, 1.1, 1] } : {})

  return (
    <div className="flex flex-col items-center gap-5 w-full" data-qa-phase={phase}>
      <Prompt>{phase === 'demo' ? '听一听，这个词是怎么拼读出来的' : phase === 'yourTurn' ? '轮到你了！点一点跳动的字母，跟着读' : '读得真好！'}</Prompt>
      <div className="sticker w-full max-w-[820px] px-6 py-8 flex flex-col items-center gap-6 relative">
        <div className="flex items-center gap-5">
          {!word.imageless && <WordImage word={word} size={110} />}
          <span className="text-2xl">{word.zh}</span>
          <SpeakerButton url={wordAudio} size={56} />
        </div>

        {/* chunks row */}
        <div className="flex items-end justify-center flex-wrap min-h-[150px]">
          {chunks.map((c, ci) => {
            const showBlocks = expanded.has(ci)
            return (
              <motion.div key={ci} layout className="flex flex-col items-center gap-2" animate={{ marginLeft: split ? 14 : 0, marginRight: split ? 14 : 0 }}>
                <AnimatePresence mode="popLayout" initial={false}>
                  {showBlocks ? (
                    <motion.div key="blocks" className="flex gap-2" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}>
                      {c.blocks.map((b, bi) => (
                        <motion.div key={bi} className="relative flex flex-col items-center gap-1" animate={pulse(`c${ci}b${bi}`)} transition={{ repeat: expected === `c${ci}b${bi}` ? Infinity : 0, duration: 1 }}>
                          <PhonicsBlock block={b} size="lg" highlight={lit === `c${ci}b${bi}`} qaNext={qa(`c${ci}b${bi}`)} onClick={phase === 'demo' ? undefined : () => tap(`c${ci}b${bi}`)} />
                          <span className="text-base text-ink-soft font-word h-6">{b.phoneme ? `/${b.phoneme}/` : '不发音'}</span>
                          <TapHand show={expected === `c${ci}b${bi}`} />
                        </motion.div>
                      ))}
                    </motion.div>
                  ) : (
                    <motion.button
                      key="chunk"
                      type="button"
                      disabled={phase === 'demo'}
                      data-qa-next={qa(split || chunks.length === 1 ? `c${ci}` : 'w')}
                      onClick={() => tap(split || chunks.length === 1 ? `c${ci}` : 'w')}
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: lit === `c${ci}` || lit === 'w' ? 1.12 : 1, ...pulse(split || chunks.length === 1 ? `c${ci}` : 'w') }}
                      exit={{ opacity: 0, scale: 0.8 }}
                      transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                      className={`relative h-[92px] px-5 flex items-center justify-center text-6xl ${
                        split ? `rounded-[22px] bg-white border-[3px] border-[var(--line)] shadow-[var(--shadow-pop)] ${c.atomic ? 'border-dashed' : ''}` : ''
                      }`}
                    >
                      <ColoredText blocks={c.blocks} />
                      <TapHand show={expected === (split || chunks.length === 1 ? `c${ci}` : 'w')} />
                    </motion.button>
                  )}
                </AnimatePresence>
                <span className="text-sm text-ink-soft h-5">{split && c.atomic && c.text.length > 1 ? '一起读' : ''}</span>
              </motion.div>
            )
          })}
        </div>

        {split && <MorphemeBar word={word} />}

        {/* whole word button (end of the read-through) */}
        {(split || expanded.size > 0) && beats.some((b) => b.kind === 'word') && (
          <motion.button
            type="button"
            disabled={phase === 'demo'}
            data-qa-next={qa('w')}
            onClick={() => tap('w')}
            animate={{ scale: lit === 'w' ? 1.1 : 1, ...pulse('w') }}
            transition={{ repeat: expected === 'w' ? Infinity : 0, duration: 1 }}
            className="relative btn bg-sun px-8 py-2 text-4xl font-word flex items-center gap-3"
          >
            <TapHand show={expected === 'w'} />
            <Icon name="arrow-right" size={28} /> {word.text}
          </motion.button>
        )}

        {word.isException && (
          <div className="rounded-2xl bg-[#FFF3C4] border-2 border-dashed border-[var(--block-irregular)] px-5 py-2 text-xl flex items-center gap-2">
            <Icon name="star" size={22} className="text-[var(--block-irregular)]" />
            特别的词：{word.irregularBlockIndexes.map((i) => `“${word.phonics[i].grapheme}”`).join('、')} 这里不按规则读，要特别记住哦！
          </div>
        )}
        <StarBurst show={phase === 'done'} />
      </div>
      <div className="h-[72px] flex items-center gap-4">
        {phase !== 'demo' && (
          <Button tone="white" onClick={startTurn}>
            再读一遍
          </Button>
        )}
        {phase === 'done' && (
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            下一个 →
          </Button>
        )}
      </div>
    </div>
  )
}
