import { motion, useReducedMotion } from 'motion/react'
import { useEffect } from 'react'
import { create } from 'zustand'

/**
 * Placeholder mascot "芽芽 Yaya" — a little sprout. Drawn in SVG + Motion.
 * Interface (mood + react()) is what a future Rive state machine will implement:
 * see docs/mascot-and-animation-brief.md.
 */
export type Mood = 'idle' | 'happy' | 'encourage' | 'think' | 'wave' | 'celebrate'

interface MascotState {
  mood: Mood
  nonce: number
  react: (m: Mood, ms?: number) => void
}

let timer: ReturnType<typeof setTimeout> | undefined
export const useMascot = create<MascotState>((set) => ({
  mood: 'idle',
  nonce: 0,
  react: (mood, ms = 1400) => {
    clearTimeout(timer)
    set((s) => ({ mood, nonce: s.nonce + 1 }))
    if (mood !== 'idle') timer = setTimeout(() => set({ mood: 'idle' }), ms)
  },
}))

export const mascotHappy = () => useMascot.getState().react('happy')
export const mascotEncourage = () => useMascot.getState().react('encourage', 1600)

const BODY = '#8BD46E'
const BODY_DARK = '#5BB450'
const INK = '#2B2A4C'

export function Mascot({ size = 120, mood: forced, className = '' }: { size?: number; mood?: Mood; className?: string }) {
  const store = useMascot()
  const mood = forced ?? store.mood
  const reduce = useReducedMotion()

  useEffect(() => () => clearTimeout(timer), [])

  const bodyAnim = reduce
    ? {}
    : mood === 'happy' || mood === 'celebrate'
      ? { y: [0, -26, 0, -12, 0], rotate: [0, -6, 6, 0] }
      : mood === 'encourage'
        ? { rotate: [0, -8, 8, -4, 0], y: [0, -4, 0] }
        : mood === 'wave'
          ? { rotate: [0, -5, 5, -5, 0] }
          : { y: [0, -5, 0] }
  const bodyTransition =
    mood === 'idle'
      ? { duration: 2.6, repeat: Infinity, ease: 'easeInOut' as const }
      : { duration: mood === 'celebrate' ? 0.9 : 0.7, repeat: mood === 'celebrate' ? 2 : 0 }

  const eyesClosedHappy = mood === 'happy' || mood === 'celebrate'

  return (
    <motion.div
      key={store.nonce}
      className={`inline-block ${className}`}
      style={{ width: size, height: size }}
      animate={bodyAnim}
      transition={bodyTransition}
      aria-hidden
    >
      <svg viewBox="0 0 120 120" width={size} height={size}>
        {/* shadow */}
        <ellipse cx="60" cy="112" rx="30" ry="5" fill="rgba(43,42,76,0.12)" />
        {/* leaves */}
        <motion.g
          style={{ originX: '60px', originY: '34px' }}
          animate={reduce ? {} : { rotate: mood === 'idle' ? [0, 6, 0] : [0, 18, -10, 0] }}
          transition={{ duration: mood === 'idle' ? 3 : 0.6, repeat: mood === 'idle' ? Infinity : 0 }}
        >
          <path d="M60 36 C58 22 46 14 34 16 C36 28 46 36 60 36Z" fill={BODY_DARK} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
          <path d="M60 36 C62 18 76 8 92 12 C88 28 74 36 60 36Z" fill={BODY} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        </motion.g>
        {/* body */}
        <path
          d="M60 34 C88 34 100 56 100 76 C100 98 82 108 60 108 C38 108 20 98 20 76 C20 56 32 34 60 34Z"
          fill={BODY}
          stroke={INK}
          strokeWidth="3.5"
        />
        {/* belly */}
        <ellipse cx="60" cy="86" rx="22" ry="16" fill="#C9F0B4" />
        {/* cheeks */}
        <ellipse cx="38" cy="78" rx="7" ry="4.5" fill="#FF9AA2" opacity="0.8" />
        <ellipse cx="82" cy="78" rx="7" ry="4.5" fill="#FF9AA2" opacity="0.8" />
        {/* eyes */}
        {eyesClosedHappy ? (
          <>
            <path d="M40 66 Q46 58 52 66" stroke={INK} strokeWidth="4" fill="none" strokeLinecap="round" />
            <path d="M68 66 Q74 58 80 66" stroke={INK} strokeWidth="4" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <motion.g
            animate={reduce ? {} : { scaleY: [1, 1, 0.1, 1] }}
            transition={{ duration: 3.5, repeat: Infinity, times: [0, 0.92, 0.95, 1] }}
            style={{ originY: '66px' }}
          >
            <circle cx="46" cy="66" r="6" fill={INK} />
            <circle cx="74" cy="66" r="6" fill={INK} />
            <circle cx="48" cy="64" r="2" fill="#fff" />
            <circle cx="76" cy="64" r="2" fill="#fff" />
            {mood === 'think' && <circle cx="74" cy="60" r="0" />}
          </motion.g>
        )}
        {/* mouth */}
        {mood === 'happy' || mood === 'celebrate' ? (
          <path d="M50 78 Q60 92 70 78 Z" fill="#E8505B" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        ) : mood === 'encourage' ? (
          <path d="M52 80 Q60 86 68 80" stroke={INK} strokeWidth="3.5" fill="none" strokeLinecap="round" />
        ) : mood === 'think' ? (
          <circle cx="62" cy="81" r="3.5" fill={INK} />
        ) : (
          <path d="M53 79 Q60 85 67 79" stroke={INK} strokeWidth="3.5" fill="none" strokeLinecap="round" />
        )}
        {/* arms */}
        <motion.path
          d="M22 78 Q10 70 12 60"
          stroke={INK}
          strokeWidth="4"
          fill="none"
          strokeLinecap="round"
          style={{ originX: '22px', originY: '78px' }}
          animate={reduce ? {} : mood === 'wave' || mood === 'celebrate' || mood === 'happy' ? { rotate: [0, 30, -10, 30, 0] } : { rotate: 0 }}
          transition={{ duration: 0.8 }}
        />
        <path d="M98 78 Q110 72 108 62" stroke={INK} strokeWidth="4" fill="none" strokeLinecap="round" />
        {mood === 'encourage' && (
          // little "you can do it" motion marks
          <g stroke={INK} strokeWidth="3" strokeLinecap="round">
            <path d="M100 44 L106 38" />
            <path d="M104 52 L112 50" />
            <path d="M94 38 L96 30" />
          </g>
        )}
        {mood === 'celebrate' && (
          <path d="M96 22c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" fill="#FFC23D" stroke={INK} strokeWidth="2" />
        )}
      </svg>
    </motion.div>
  )
}
