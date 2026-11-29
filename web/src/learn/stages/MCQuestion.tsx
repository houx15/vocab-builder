import { motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { assetUrl, wordById, type Pack, type Word } from '../../lib/content'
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
  const tryAdd = (ids: string[]) => {
    for (const id of shuffle(ids, rand)) {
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
  onAnswer,
}: {
  pack: Pack
  word: Word
  type: MCType
  preferIds?: string[]
  onAnswer: (correct: boolean, answer: string, responseMs: number) => void
}) {
  const audio = assetUrl(word.audio)
  const t0 = useRef(performance.now())
  const [picked, setPicked] = useState<string | null>(null)

  const options = useMemo<Option[]>(() => {
    const seed = hashString(word.id + type)
    const rand = mulberry32(seed)
    if (type === 'listen_spelling') {
      return shuffle(
        [word.text, ...word.reviewDistractors.spelling].map((s) => ({
          key: s,
          correct: s === word.text,
          label: <span className="font-word text-5xl font-bold">{s}</span>,
        })),
        rand,
      )
    }
    const ds = distractorWords(pack, word, preferIds, seed)
    if (type === 'meaning_word') {
      return shuffle(
        [word, ...ds].map((w) => ({ key: w.id, correct: w.id === word.id, label: <span className="font-word text-5xl font-bold">{w.text}</span> })),
        rand,
      )
    }
    // word_meaning: picture if every option has one, otherwise Chinese
    const all = [word, ...ds]
    const pictures = all.every((w) => w.image)
    return shuffle(
      all.map((w) => ({
        key: w.id,
        correct: w.id === word.id,
        label: pictures ? <img src={assetUrl(w.image!)} alt="" className="w-[110px] h-[110px]" draggable={false} /> : <span className="text-3xl">{w.zh}</span>,
      })),
      rand,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.id, type])

  useOnce(() => {
    if (type !== 'meaning_word') void play(audio)
  }, 250)

  const choose = async (o: Option) => {
    if (picked) return
    setPicked(o.key)
    const ms = Math.round(performance.now() - t0.current)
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

  const showImageStem = type === 'meaning_word' && word.image

  return (
    <div className="flex flex-col items-center gap-6 w-full" data-testid="mc" data-word-id={word.id} data-mc={type}>
      <div className="sticker w-full max-w-[720px] px-6 py-6 flex flex-col items-center gap-3 min-h-[200px] justify-center">
        {type === 'listen_spelling' && (
          // meaning is always visible (product feedback: never hear-and-pick without the meaning)
          <>
            <p className="text-xl text-ink-soft font-display">听一听，选出正确的拼写</p>
            <div className="flex items-center gap-6">
              {word.image && <WordImage word={word} size={120} />}
              <div className="flex flex-col items-center gap-2">
                <SpeakerButton url={audio} size={84} />
                <span className="text-2xl">{word.zh}</span>
              </div>
            </div>
          </>
        )}
        {type === 'meaning_word' && (
          <>
            <p className="text-xl text-ink-soft font-display">这是哪个单词？</p>
            {showImageStem && <WordImage word={word} size={130} />}
            <p className="text-4xl">{word.zh}</p>
          </>
        )}
        {type === 'word_meaning' && (
          <>
            <p className="text-xl text-ink-soft font-display">这个单词是什么意思？</p>
            <div className="flex items-center gap-4">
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
