import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { assetUrl, promptImage, spellingMatches, type Word } from '../../lib/content'
import { play, sfx } from '../../lib/audio'
import { collectionStore } from '../../lib/session'
import { BLOCK_COLOR, JoinedWord } from '../../components/Block'
import { LetterKeyboard } from '../../components/Keyboard'
import { Button, Prompt, Shake, SpeakerButton, StarBurst } from '../../components/ui'
import { mascotEncourage, mascotHappy } from '../../components/Mascot'
import { WordImage, useReadOnlyLearn, useRecorder, type StageProps } from '../common'
import { Icon } from '../../components/Icon'

/** Map a letter position in the word to its phonics block index. */
function blockAt(word: Word, pos: number): number {
  let acc = 0
  for (let i = 0; i < word.phonics.length; i++) {
    acc += word.phonics[i].grapheme.length
    if (pos < acc) return i
  }
  return -1
}

function HintRow({ word, level }: { word: Word; level: number }) {
  const hidden = new Set<number>()
  if (level === 1) word.phonics.forEach((_, i) => i > 0 && hidden.add(i))
  if (level === 2) hidden.add(word.defaultBlankOrder[0] ?? 0)
  return (
    <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="flex flex-wrap justify-center gap-2 items-end font-word text-2xl sm:text-4xl">
      {word.phonics.map((b, i) => (
        <span key={i} className="flex gap-[2px] px-2 py-1 rounded-xl bg-bg-deep border-2 border-ink/15">
          {[...b.grapheme].map((ch, j) => (
            <span key={j} className="w-[1ch] text-center" style={{ color: hidden.has(i) ? 'transparent' : BLOCK_COLOR[b.type], borderBottom: '3px solid rgba(43,42,76,.35)' }}>
              {hidden.has(i) ? '_' : ch}
            </span>
          ))}
        </span>
      ))}
    </motion.div>
  )
}

/** S5 整词拼写 (spec 4.6). The key mastery stage. */
export function S5Spell({ pack, word, onDone, context = 'learn' }: StageProps) {
  const readOnly = useReadOnlyLearn()
  const { rec } = useRecorder(pack, context)
  const audio = assetUrl(word.audio)
  const [typed, setTyped] = useState('')
  const [hint, setHint] = useState(0)
  const [wrong, setWrong] = useState(0)
  const [result, setResult] = useState<null | 'perfect' | 'ok'>(null)
  const [caseNote, setCaseNote] = useState(false)
  const submitted = useRef(0)
  const firstError = useRef<{ idx: number; g: string; answer: string } | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => void play(audio), result ? 200 : 400)
    return () => clearTimeout(timer)
  }, [audio, result])

  // Keep the last attempt visible briefly, but let the next keystroke start a new one immediately.
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 450)
    return () => clearTimeout(timer)
  }, [feedback])

  const onKey = useCallback((ch: string) => {
    if (result) return
    setFeedback('')
    setTyped((t) => (t.length < word.text.length + 3 ? t + ch : t))
  }, [result, word.text.length])
  const onBackspace = useCallback(() => {
    if (result) return
    setFeedback('')
    setTyped((t) => t.slice(0, -1))
  }, [result])

  const onEnter = useCallback(() => {
    if (result || !typed.trim()) return
    const matches = spellingMatches(word, typed)
    if (!matches) {
      setFeedback(typed)
      setTyped('')
    }
    if (!matches && typed.trim().toLowerCase() === word.text.toLowerCase()) {
      // letters all right, only capitals differ (e.g. "i" for "I"): not a spelling mistake — just say so
      setCaseNote(true)
      sfx('soft')
      return
    }
    submitted.current++
    if (matches) {
      const perfect = submitted.current === 1 && hint === 0
      const fe = firstError.current
      rec('S5_spell', word.id, perfect, {
        hintsUsed: hint,
        errorBlockIndex: fe?.idx ?? null,
        errorGrapheme: fe?.g ?? null,
        answer: fe?.answer ?? typed,
      })
      setResult(perfect ? 'perfect' : 'ok')
      if (!readOnly && perfect && word.isException) collectionStore.add('exceptionWords', word.id)
      sfx(perfect ? 'win' : 'good')
      mascotHappy()
    } else {
      if (!firstError.current) {
        const t = typed.toLowerCase()
        const w = word.text.toLowerCase()
        let i = 0
        while (i < t.length && i < w.length && t[i] === w[i]) i++
        const bi = blockAt(word, Math.min(i, w.length - 1))
        firstError.current = { idx: bi, g: word.phonics[bi]?.grapheme ?? '', answer: typed }
      }
      sfx('soft')
      mascotEncourage()
      setWrong((n) => n + 1)
      setHint((h) => Math.min(3, h + 1))
    }
  }, [readOnly, result, typed, word, hint, rec])

  return (
    <div className="flex flex-col items-center gap-4 w-full" data-qa-type={result ? undefined : word.text}>
      <Prompt>{hint === 3 ? '照着拼一遍吧' : '听读音，自己拼出整个单词'}</Prompt>
      <div className="sticker w-full max-w-[760px] px-4 sm:px-6 py-5 flex flex-col items-center gap-3 relative">
        <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-6">
          {!word.imageless && promptImage(word) && <WordImage word={word} size={110} />}
          <div className="text-2xl sm:text-3xl">{word.zh}</div>
          <SpeakerButton url={audio} />
        </div>
        {caseNote && !result && (
          <p className="text-xl text-ink">
            字母都对啦！这个词要用<b>大写</b>：<span className="font-word font-bold text-3xl">{word.text}</span>（按 ⇧ 键打大写）
          </p>
        )}
        <div className="min-h-[60px] flex items-center">{hint > 0 && !result && (hint === 3 ? <JoinedWord word={word} size="md" /> : <HintRow word={word} level={hint} />)}</div>
        <Shake trigger={wrong} className="w-full max-w-[540px]">
          <div className="spell-answer min-h-[86px] rounded-2xl border border-[var(--line)] bg-white flex flex-wrap items-center justify-center px-3 py-1 gap-[2px] font-word text-3xl sm:text-6xl font-bold">
            <AnimatePresence mode="popLayout">
              {result ? (
                <motion.div key="r" initial={{ scale: 0.6 }} animate={{ scale: [0.6, 1.2, 1] }}>
                  <JoinedWord word={word} size="lg" />
                </motion.div>
              ) : (
                [...(feedback || typed)].map((ch, i) => {
                  const bi = blockAt(word, i)
                  const t = bi >= 0 ? word.phonics[bi].type : 'consonant'
                  return (
                    <motion.span key={i} className="whitespace-pre" initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} style={{ color: bi >= 0 && t !== 'magic_e' && t !== 'silent' ? BLOCK_COLOR[t] : 'var(--ink-soft)' }}>
                      {ch}
                    </motion.span>
                  )
                })
              )}
            </AnimatePresence>
            {!result && <motion.span animate={{ opacity: [1, 0, 1] }} transition={{ repeat: Infinity, duration: 1 }} className="w-[3px] h-[1em] bg-ink/60 rounded ml-1" />}
          </div>
        </Shake>
        {result && (
          <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="text-2xl font-display text-grass">
            {result === 'perfect' ? '太棒了！你一次就拼对了！' : wrong > 0 ? '拼对啦！下次争取一次就拼对～' : '拼对啦！下次试试不用提示～'}
          </motion.p>
        )}
        <StarBurst show={result === 'perfect'} count={14} />
        {!result && hint < 3 && (
          <button type="button" className="self-end min-[701px]:absolute min-[701px]:top-4 min-[701px]:right-4 btn bg-white text-base px-3" onClick={() => setHint((h) => Math.min(3, h + 1))}>
            <span className="inline-flex items-center gap-1"><Icon name="bulb" size={22} />提示</span>
          </button>
        )}
      </div>
      {result ? (
        <div className="h-[200px] flex items-center">
          <Button tone="grass" size="lg" onClick={onDone} data-qa-next>
            下一个 →
          </Button>
        </div>
      ) : (
        <LetterKeyboard onKey={onKey} onBackspace={onBackspace} onEnter={onEnter}
          allowSpace={word.text.includes(' ')} allowApostrophe={/['’]/.test(word.text)} allowSymbols={/[^a-zA-Z '’]/.test(word.text)} />
      )}
    </div>
  )
}
