import { AnimatePresence, motion } from 'motion/react'
import { Fragment, useMemo, useRef, useState } from 'react'
import { assetUrl, phonemeUrl, type Block, type Word } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { BLOCK_COLOR, MorphemeBar, PhonicsBlock } from '../../components/Block'
import { Button, Prompt, SpeakerButton, StarBurst } from '../../components/ui'
import { Icon } from '../../components/Icon'
import { mascotHappy } from '../../components/Mascot'
import { WordImage, useOnce, useRecorder, type StageProps } from '../common'

type Chunk = Word['readingChunks'][number]
type Part = Word['wordParts'][number]
type Phase = 'reading' | 'done'

/** One piece of the read-through: a sound, a chunk, or the whole word. */
interface Beat {
  id: string
  kind: 'block' | 'chunk' | 'word' | 'part'
  chunk: number
  block?: number
  part?: number
}

function chunksOf(word: Word): Chunk[] {
  if (word.readingChunks.length > 0) return word.readingChunks
  return [{ text: word.text, ipa: word.ipa, blocks: word.phonics, atomic: false, audio: null, seen: false }]
}

/** The chunks row in pieces: single chunks, and runs of chunks that are a word (father). */
function segmentsOf(chunks: Chunk[], parts: Part[]): { part: number | null; chunks: number[] }[] {
  const out: { part: number | null; chunks: number[] }[] = []
  for (let ci = 0; ci < chunks.length; ) {
    const pi = parts.findIndex((p) => p.chunkStart === ci)
    const end = pi >= 0 ? parts[pi].chunkEnd : ci + 1
    out.push({ part: pi >= 0 ? pi : null, chunks: Array.from({ length: end - ci }, (_, k) => ci + k) })
    ci = end
  }
  return out
}

/** Pauses of the read-through (ms): slow enough for a child to follow each piece. */
const PAUSE = { start: 500, afterWord: 700, chunkAppears: 650, split: 600, block: 450, merge: 500, afterChunk: 800, join: 700, partAppears: 600, afterPart: 700 }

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
 * S2 拆分朗读 (spec 4.3; decisions.md #29, #72): one slow read-through. The whole word is read,
 * then the chunks appear one at a time as they are read (jump, then ing); a chunk with several
 * sounds opens into them first (j-u-m-p → jump). At the end the chunks join and the word is
 * read again. No "your turn" loop: afterwards any piece can be tapped to hear it again, and
 * the only button is 下一个 at the bottom. Not scored (one completion event).
 * decisions.md #74: a chunk the book already opened (grand after grandma) is read whole; a run
 * of chunks that is a word on its own (father in grandfather) is first shown as that word, with
 * its picture, meaning and recording, then sounded out as usual and read as the word again.
 */
export function S2Phonics({ pack, word, onDone, context = 'learn' }: StageProps) {
  const { rec } = useRecorder(pack, context)
  const chunks = useMemo(() => chunksOf(word), [word])
  const parts = useMemo(() => (word.readingChunks.length > 1 ? word.wordParts : []), [word])
  const segments = useMemo(() => segmentsOf(chunks, parts), [chunks, parts])
  const [partsShown, setPartsShown] = useState(0) // word parts pointed out so far
  const wordAudio = assetUrl(word.audio)
  const [phase, setPhase] = useState<Phase>('reading')
  const [shown, setShown] = useState(chunks.length > 1 ? 0 : 1) // chunks that have appeared
  const [joined, setJoined] = useState(true) // chunks shown together as the word
  const [expanded, setExpanded] = useState<number | null>(null) // chunk shown as its sounds
  const [lit, setLit] = useState<string | null>(null)
  const cancelled = useRef(false)
  const busy = useRef(false)
  const multi = chunks.length > 1

  const chunkAudio = (ci: number) => {
    const c = chunks[ci]
    return c.audio ? assetUrl(c.audio) : chunks.length === 1 ? wordAudio : null
  }

  const playBeat = async (b: Beat) => {
    setLit(b.id)
    if (b.kind === 'block') {
      const blk = chunks[b.chunk].blocks[b.block!]
      const url = blk.phoneme ? phonemeUrl(pack, blk.phoneme) : null
      if (url) await play(url)
      else await sleep(450)
    } else if (b.kind === 'part') {
      await play(assetUrl(parts[b.part!].audio))
    } else if (b.kind === 'chunk') {
      const url = chunkAudio(b.chunk)
      if (url) await play(url)
      else await sleep(450)
    } else await play(wordAudio)
    setLit(null)
  }

  useOnce(() => {
    const run = async () => {
      const wait = async (ms: number) => {
        await sleep(ms)
        return !cancelled.current
      }
      if (!(await wait(PAUSE.start))) return
      await playBeat({ id: 'w', kind: 'word', chunk: -1 })
      if (!(await wait(PAUSE.afterWord))) return
      if (multi) {
        setJoined(false)
        setShown(0)
        if (!(await wait(PAUSE.split))) return
      }
      for (let ci = 0; ci < chunks.length; ci++) {
        const c = chunks[ci]
        const startsPart = parts.findIndex((p) => p.chunkStart === ci)
        if (startsPart >= 0) {
          // "father is a word too": its picture and meaning, its own recording, then its sounds
          setPartsShown(startsPart + 1)
          if (!(await wait(PAUSE.partAppears))) return
          await playBeat({ id: `p${startsPart}`, kind: 'part', chunk: ci, part: startsPart })
          if (!(await wait(PAUSE.afterPart))) return
        }
        setShown(ci + 1)
        if (!(await wait(PAUSE.chunkAppears))) return
        if (!c.atomic && c.blocks.length > 1 && !c.seen) {
          setExpanded(ci)
          if (!(await wait(PAUSE.split))) return
          for (let bi = 0; bi < c.blocks.length; bi++) {
            await playBeat({ id: `c${ci}b${bi}`, kind: 'block', chunk: ci, block: bi })
            if (!(await wait(PAUSE.block))) return
          }
          setExpanded(null) // the sounds merge back into the chunk before it is read as a whole
          if (!(await wait(PAUSE.merge))) return
        }
        await playBeat({ id: `c${ci}`, kind: 'chunk', chunk: ci })
        if (!(await wait(PAUSE.afterChunk))) return
        const endsPart = parts.findIndex((p) => p.chunkEnd === ci + 1)
        if (endsPart >= 0) {
          await playBeat({ id: `p${endsPart}`, kind: 'part', chunk: ci, part: endsPart })
          if (!(await wait(PAUSE.afterChunk))) return
        }
      }
      if (multi) {
        setJoined(true)
        if (!(await wait(PAUSE.join))) return
        await playBeat({ id: 'w', kind: 'word', chunk: -1 })
      }
      if (cancelled.current) return
      rec('S2_tap', word.id, true)
      mascotHappy()
      sfx('good')
      setJoined(!multi)
      setPhase('done')
    }
    void run()
    return () => {
      cancelled.current = true
    }
  })

  // after the read-through: tap a piece to hear it again (one at a time)
  const replay = async (b: Beat) => {
    if (phase !== 'done' || busy.current) return
    busy.current = true
    sfx('pop')
    if (b.kind === 'chunk' && !chunks[b.chunk].atomic && chunks[b.chunk].blocks.length > 1) {
      setExpanded(b.chunk)
      await sleep(PAUSE.split)
      for (let bi = 0; bi < chunks[b.chunk].blocks.length; bi++) {
        await playBeat({ id: `c${b.chunk}b${bi}`, kind: 'block', chunk: b.chunk, block: bi })
        await sleep(PAUSE.block)
      }
      setExpanded(null)
      await sleep(PAUSE.merge)
    }
    await playBeat(b)
    busy.current = false
  }

  const replayPart = async (pi: number) => {
    if (phase !== 'done' || busy.current) return
    busy.current = true
    sfx('pop')
    await playBeat({ id: `p${pi}`, kind: 'part', chunk: parts[pi].chunkStart, part: pi })
    busy.current = false
  }

  const split = !joined
  const renderChunk = (ci: number) => {
    const c = chunks[ci]
    const visible = joined || ci < shown
    return (
      <motion.div
        key={ci}
        layout
        className="flex flex-col items-center gap-2"
        animate={{ marginLeft: split ? 14 : 0, marginRight: split ? 14 : 0, opacity: visible ? 1 : 0, y: visible ? 0 : 16 }}
        transition={{ duration: 0.45 }}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {expanded === ci ? (
            <motion.div key="blocks" className="flex gap-2" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}>
              {c.blocks.map((b, bi) => (
                <div key={bi} className="relative flex flex-col items-center gap-1">
                  <PhonicsBlock block={b} size="lg" highlight={lit === `c${ci}b${bi}`} onClick={phase === 'done' ? () => replay({ id: `c${ci}b${bi}`, kind: 'block', chunk: ci, block: bi }) : undefined} />
                  <span className="text-base text-ink-soft font-word h-6">{b.phoneme ? `/${b.phoneme}/` : '不发音'}</span>
                </div>
              ))}
            </motion.div>
          ) : (
            <motion.button
              key="chunk"
              type="button"
              disabled={phase !== 'done'}
              onClick={() => replay(split ? { id: `c${ci}`, kind: 'chunk', chunk: ci } : { id: 'w', kind: 'word', chunk: -1 })}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: lit === `c${ci}` || lit === 'w' ? 1.12 : 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 400, damping: 20 }}
              className={`relative h-[92px] px-5 flex items-center justify-center text-6xl ${
                split ? `rounded-[22px] bg-white border-[3px] border-[var(--line)] shadow-[var(--shadow-pop)] ${c.atomic ? 'border-dashed' : ''}` : ''
              }`}
            >
              <ColoredText blocks={c.blocks} />
            </motion.button>
          )}
        </AnimatePresence>
        <span className="text-sm text-ink-soft h-5">{split && c.atomic && c.text.length > 1 ? '一起读' : ''}</span>
      </motion.div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-5 w-full" data-qa-phase={phase} data-qa-busy={phase === 'reading' || undefined}>
      <Prompt>{phase === 'reading' ? '听一听，这个词是怎么一块一块读出来的' : '读得真好！点一点，可以再听一遍'}</Prompt>
      <div className="sticker w-full max-w-[820px] px-6 py-8 flex flex-col items-center gap-6 relative">
        <div className="flex items-center gap-5">
          {!word.imageless && <WordImage word={word} size={110} />}
          <span className="text-2xl">{word.zh}</span>
          <SpeakerButton url={wordAudio} size={56} />
        </div>

        {/* chunks row: chunks appear one by one while they are read; a word inside the word gets a frame */}
        <div className="flex items-end justify-center flex-wrap min-h-[150px]">
          {segments.map((seg, si) => {
            if (seg.part === null) return <Fragment key={si}>{seg.chunks.map(renderChunk)}</Fragment>
            const p = parts[seg.part]
            const on = split && seg.part < partsShown
            return (
              <div key={si} data-qa-word-part={on ? p.text : undefined} className={`flex flex-col items-center rounded-[28px] outline-dashed outline-[3px] -outline-offset-[3px] transition-[outline-color] duration-300 ${on ? 'outline-[var(--block-vowel)]' : 'outline-transparent'}`}>
                <motion.button
                  type="button"
                  disabled={phase !== 'done'}
                  onClick={() => replayPart(seg.part!)}
                  animate={{ opacity: on ? 1 : 0, scale: lit === `p${seg.part}` ? 1.12 : 1 }}
                  className="flex items-center gap-2 px-3 pt-2 h-[60px]"
                  aria-hidden={!on}
                >
                  {p.image && <img src={assetUrl(p.image)} alt="" className="w-11 h-11 select-none" draggable={false} />}
                  <span className="font-word font-bold text-3xl">{p.text}</span>
                  <span className="text-lg">{p.zh}</span>
                  <span className="text-sm text-ink-soft">这也是一个词</span>
                </motion.button>
                <div className="flex items-end">{seg.chunks.map(renderChunk)}</div>
              </div>
            )
          })}
        </div>

        {split && <MorphemeBar word={word} />}

        {word.isException && (
          <div className="rounded-2xl bg-[#FFF3C4] border-2 border-dashed border-[var(--block-irregular)] px-5 py-2 text-xl flex items-center gap-2">
            <Icon name="star" size={22} className="text-[var(--block-irregular)]" />
            特别的词：{word.irregularBlockIndexes.map((i) => `“${word.phonics[i].grapheme}”`).join('、')} 这里不按规则读，要特别记住哦！
          </div>
        )}
        <StarBurst show={phase === 'done'} />
      </div>
      <div className="h-[72px] flex items-center gap-4">
        {phase === 'done' && (
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            下一个 →
          </Button>
        )}
      </div>
    </div>
  )
}
