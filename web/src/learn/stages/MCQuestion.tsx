import { motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl, promptImage, wordById, type Pack, type Word } from '../../lib/content'
import { play, sfx, sleep } from '../../lib/audio'
import { hashString, mulberry32, shuffle } from '../../lib/rng'
import { SpeakerButton } from '../../components/ui'
import { mascotEncourage, mascotHappy } from '../../components/Mascot'
import { WordImage, useOnce } from '../common'
import { JoinedWord } from '../../components/Block'
import type { Activity } from '../../lib/types'

export type MCType = 'listen_spelling' | 'meaning_word' | 'word_meaning'
export const MC_TYPES: MCType[] = ['listen_spelling', 'meaning_word', 'word_meaning']
export const MC_ACTIVITY: Record<MCType, Activity> = {
  listen_spelling: 'MC_listen_spelling',
  meaning_word: 'MC_meaning_word',
  word_meaning: 'MC_word_meaning',
}

/** Meaning cores: drop notes in brackets, split alternatives (这个；那个). */
function meaningCores(zh: string): string[] {
  return zh
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .split(/[；;，,、/]/)
    .map((x) => x.trim())
    .filter(Boolean)
}
export function sameMeaning(a: string, b: string): boolean {
  if (a === b) return true
  const ca = meaningCores(a)
  return meaningCores(b).some((x) => ca.includes(x))
}

/** Pick 3 distractor words: preferred ids first (same group/unit), then the pack's meaning distractors, then anything. */
export function distractorWords(pack: Pack, word: Word, preferIds: string[], seed: number): Word[] {
  const rand = mulberry32(seed)
  const seen = new Set([word.id])
  const out: Word[] = []
  // same word class first: with the class shown on every option, a lone noun among verbs gives the answer away
  const tryAdd = (ids: string[]) => {
    const order = shuffle(ids, rand)
    order.sort((a, b) => Number(wordById(pack, a)?.pos !== word.pos) - Number(wordById(pack, b)?.pos !== word.pos))
    for (const id of order) {
      if (out.length >= 3 || seen.has(id)) continue
      const w = wordById(pack, id)
      // no two options may mean (nearly) the same: 一 vs 一（个）
      if (w && !out.concat(word).some((o) => sameMeaning(o.zh, w.zh))) {
        seen.add(id)
        out.push(w)
      }
    }
  }
  tryAdd(preferIds)
  tryAdd(word.reviewDistractors.meaningWordIds)
  tryAdd(pack.words.map((w) => w.id))
  return out
}

/** One answer choice, before rendering: English word, Chinese gloss or picture. */
export interface ChoiceSpec {
  key: string
  correct: boolean
  kind: 'word' | 'zh' | 'image'
  value: string
  /** word class (n. / v. ...), shown on the option; missing for older packs' own options */
  pos?: string
}

/**
 * The 4 choices for a meaning question. When the pack lists its own options for the word
 * (meaningOptions: look/sound-alike words; wordOptions: close meaning or sound) those are used,
 * so even a 4-word unit gets real choices; otherwise the unit's other words are used.
 */
export function mcChoices(pack: Pack, word: Word, type: Exclude<MCType, 'listen_spelling'>, preferIds: string[] = []): ChoiceSpec[] {
  const seed = hashString(word.id + type)
  const rand = mulberry32(seed)
  const own = type === 'word_meaning' ? word.reviewDistractors.meaningOptions : word.reviewDistractors.wordOptions
  if (own && own.length === 3) {
    const answer = type === 'word_meaning' ? word.zh : word.text
    const kind = type === 'word_meaning' ? 'zh' : 'word'
    return shuffle(
      [
        { key: word.id, correct: true, kind, value: answer, pos: word.pos },
        ...own.map((o) => ({ key: `opt:${o.text}`, correct: false, kind, value: kind === 'zh' ? o.zh : o.text, pos: o.pos ?? undefined })),
      ] as ChoiceSpec[],
      rand,
    )
  }
  const all = [word, ...distractorWords(pack, word, preferIds, seed)]
  if (type === 'meaning_word') {
    return shuffle(all.map((w) => ({ key: w.id, correct: w.id === word.id, kind: 'word' as const, value: w.text, pos: w.pos })), rand)
  }
  // word_meaning: picture if every option has one, otherwise Chinese
  const pictures = all.every(promptImage)
  return shuffle(
    all.map((w) => ({ key: w.id, correct: w.id === word.id, kind: pictures ? ('image' as const) : ('zh' as const), value: pictures ? w.image! : w.zh, pos: w.pos })),
    rand,
  )
}

/** Word class tag (n. / v. / adj. ...) next to a word or gloss: part of what the child learns. */
export function PosTag({ pos, className = '' }: { pos?: string | null; className?: string }) {
  if (!pos) return null
  return <span className={`font-word text-lg text-ink-soft italic ${className}`}>{pos}</span>
}

const optionSize = (word: string) => word.length > 14 ? 'text-xl sm:text-2xl' : word.length > 8 ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-5xl'
/** Long glosses (叔叔；伯伯；舅舅；姑父；姨父) get smaller type so they fit a half-width button. */
const zhSize = (zh: string) => (zh.length <= 6 ? 'text-3xl' : zh.length <= 10 ? 'text-2xl' : 'text-xl')

interface Option {
  key: string
  correct: boolean
  label: React.ReactNode
}

/**
 * Quick multiple-choice question (spec 7.4) used by group quiz, unit quiz and review.
 * First choice is final; on a miss the right answer is shown for ~1s.
 */
export function MCQuestion({
  pack,
  word,
  type,
  preferIds = [],
  onChoose,
  onAnswer,
}: {
  pack: Pack
  word: Word
  type: MCType
  preferIds?: string[]
  onChoose?: (correct: boolean, answer: string, responseMs: number) => void
  onAnswer: (correct: boolean, answer: string, responseMs: number) => void
}) {
  const audio = assetUrl(word.audio)
  const t0 = useRef(performance.now())
  const [picked, setPicked] = useState<string | null>(null)

  const options = useMemo<Option[]>(() => {
    if (type === 'listen_spelling') {
      const rand = mulberry32(hashString(word.id + type))
      return shuffle(
        [word.text, ...word.reviewDistractors.spelling].map((s) => ({
          key: s,
          correct: s === word.text,
          label: <span className={`font-word font-bold [overflow-wrap:anywhere] ${optionSize(s)}`}>{s}</span>,
        })),
        rand,
      )
    }
    return mcChoices(pack, word, type, preferIds).map((c) => ({
      key: c.key,
      correct: c.correct,
      label: (
        <span className={`flex flex-wrap min-w-0 items-baseline justify-center gap-2 ${c.kind === 'image' ? 'flex-col !items-center' : ''}`}>
          {c.kind === 'zh' && <PosTag pos={c.pos} />}
          {c.kind === 'image' ? (
            <img src={assetUrl(c.value)} alt="" className="w-[110px] h-[110px]" draggable={false} />
          ) : c.kind === 'zh' ? (
            <span className={`${zhSize(c.value)} leading-snug`}>{c.value}</span>
          ) : (
            <span className={`font-word font-bold [overflow-wrap:anywhere] ${optionSize(c.value)}`}>{c.value}</span>
          )}
          {c.kind !== 'zh' && <PosTag pos={c.pos} />}
        </span>
      ),
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.id, type])

  useOnce(() => {
    if (type !== 'meaning_word') void play(audio)
  }, 250)

  const choose = async (o: Option) => {
    if (picked) return
    setPicked(o.key)
    const ms = Math.round(performance.now() - t0.current)
    onChoose?.(o.correct, o.key, ms)
    if (o.correct) {
      sfx('good')
      mascotHappy()
      await sleep(650)
    } else {
      sfx('soft')
      mascotEncourage()
      void play(audio)
      await sleep(1300)
    }
    onAnswer(o.correct, o.key, ms)
  }

  const showImageStem = type === 'meaning_word' && promptImage(word)

  return (
    <div className="flex flex-col items-center gap-6 w-full" data-testid="mc" data-word-id={word.id} data-mc={type}>
      <div className="sticker w-full max-w-[720px] px-6 py-6 flex flex-col items-center gap-3 min-h-[200px] justify-center">
        {type === 'listen_spelling' && (
          // meaning is always visible (product feedback: never hear-and-pick without the meaning)
          <>
            <p className="text-xl text-ink-soft font-display">听一听，选出正确的拼写</p>
            <div className="flex items-center gap-6">
              {promptImage(word) && <WordImage word={word} size={120} />}
              <div className="flex flex-col items-center gap-2">
                <SpeakerButton url={audio} size={84} />
                <span className="text-2xl flex items-baseline gap-2"><PosTag pos={word.pos} />{word.zh}</span>
              </div>
            </div>
          </>
        )}
        {type === 'meaning_word' && (
          <>
            <p className="text-xl text-ink-soft font-display">这是哪个单词？</p>
            {showImageStem && <WordImage word={word} size={130} />}
            <p className={`${word.zh.length > 8 ? 'text-3xl' : 'text-4xl'} leading-snug text-center`}><PosTag pos={word.pos} /> {word.zh}</p>
          </>
        )}
        {type === 'word_meaning' && (
          <>
            <p className="text-xl text-ink-soft font-display">这个单词是什么意思？</p>
            <div className="flex max-w-full flex-wrap justify-center items-center gap-4">
              <JoinedWord word={word} size="lg" colored={false} />
              <SpeakerButton url={audio} />
            </div>
          </>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4 w-full max-w-[720px]">
        {options.map((o, i) => {
          const state = picked === null ? 'idle' : o.correct ? 'right' : picked === o.key ? 'wrongPick' : 'other'
          return (
            <motion.button
              key={o.key}
              type="button"
              data-option={o.key}
              data-qa-next={(picked === null && o.correct) || undefined}
              initial={{ opacity: 0, y: 20 }}
              animate={
                state === 'right'
                  ? { opacity: 1, y: 0, scale: [1, 1.08, 1] }
                  : state === 'wrongPick'
                    ? { opacity: 1, y: 0, x: [0, -10, 10, -6, 6, 0] }
                    : { opacity: state === 'other' ? 0.45 : 1, y: 0 }
              }
              transition={{ delay: picked ? 0 : i * 0.06, duration: 0.35 }}
              whileTap={picked ? undefined : { scale: 0.95 }}
              onClick={() => choose(o)}
              className={`btn !rounded-3xl min-h-[120px] flex items-center justify-center ${state === 'right' ? '!bg-grass text-white' : 'bg-white text-ink'}`}
            >
              {o.label}
            </motion.button>
          )
        })}
      </div>
    </div>
  )
}
