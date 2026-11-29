import { motion } from 'motion/react'
import { useCallback, useEffect, useRef } from 'react'
import { assetUrl, sentenceById, type Pack, type Word } from '../lib/content'
import { useSession } from '../lib/session'
import type { Activity, Attempt, AttemptContext } from '../lib/types'

export interface StageProps {
  pack: Pack
  word: Word
  onDone: () => void
  context?: AttemptContext
}

export function useRecorder(pack: Pack, context: AttemptContext = 'learn') {
  const record = useSession((s) => s.record)
  const started = useRef(performance.now())
  const reset = useCallback(() => {
    started.current = performance.now()
  }, [])
  const rec = useCallback(
    (activity: Activity, wordId: string | null, correct: boolean, extra: Partial<Omit<Attempt, 'id' | 'clientTs'>> = {}) => {
      record({
        unitId: pack.unit.id,
        context,
        activity,
        wordId,
        correct,
        hintsUsed: 0,
        responseMs: Math.round(performance.now() - started.current),
        ...extra,
      })
      // the next answer is timed from this one (sequential questions on one screen: flashcards, cloze)
      started.current = performance.now()
    },
    [record, pack.unit.id, context],
  )
  return { rec, resetTimer: reset }
}

/** Runs `fn` once after mount (guards against React StrictMode double effects). */
export function useOnce(fn: () => void | Promise<void> | (() => void), delay = 0) {
  const done = useRef(false)
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (done.current) return
    const t = setTimeout(() => {
      done.current = true
      const r = fn()
      if (typeof r === 'function') cleanup.current = r
    }, delay)
    return () => {
      clearTimeout(t)
      // StrictMode re-runs effects; only reset if fn never ran.
      if (!done.current) return
      cleanup.current?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

export function WordImage({ word, size = 220 }: { word: Word; size?: number }) {
  if (!word.image) return null
  return (
    <motion.img
      src={assetUrl(word.image)}
      alt=""
      draggable={false}
      initial={{ scale: 0.3, rotate: -12, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.15 }}
      style={{ width: size, height: size }}
      className="select-none"
    />
  )
}

/** Example sentence with the target word highlighted. */
export function ExampleSentence({ pack, word, strong = false }: { pack: Pack; word: Word; strong?: boolean }) {
  const s = sentenceById(pack, word.exampleSentenceId)
  if (!s) return null
  const re = new RegExp(`\\b(${word.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i')
  const parts = s.text.split(re)
  return (
    <div className={`text-center ${strong ? 'text-4xl text-ink' : 'text-2xl text-ink-soft/80'} font-word`}>
      <p>
        {parts.map((p, i) =>
          re.test(p) && p.toLowerCase() === word.text.toLowerCase() ? (
            <mark key={i} className={`rounded-lg px-1 ${strong ? 'bg-sun' : 'bg-sun/40'} text-ink`}>
              {p}
            </mark>
          ) : (
            <span key={i}>{p}</span>
          ),
        )}
      </p>
      <p className={`font-sans mt-1 ${strong ? 'text-xl text-ink-soft' : 'text-base text-ink-soft/70'}`}>{s.zh}</p>
    </div>
  )
}
