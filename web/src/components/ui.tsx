import { AnimatePresence, motion, useAnimationControls } from 'motion/react'
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { play, sfx } from '../lib/audio'
import { Icon, StarShape } from './Icon'

type Tone = 'sun' | 'grass' | 'sky' | 'coral' | 'grape' | 'white'
const TONE: Record<Tone, string> = {
  sun: 'bg-sun text-ink',
  grass: 'bg-grass text-white',
  sky: 'bg-sky text-ink',
  coral: 'bg-coral text-white',
  grape: 'bg-grape text-white',
  white: 'bg-white text-ink',
}

export function Button({
  tone = 'sun',
  size = 'md',
  className = '',
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: 'sm' | 'md' | 'lg' }) {
  const sz = size === 'lg' ? 'text-3xl px-10 py-4' : size === 'sm' ? 'text-lg px-5 py-2' : 'text-2xl px-8 py-3'
  return (
    <button
      type="button"
      className={`btn ${TONE[tone]} ${sz} ${className}`}
      onClick={(e) => {
        sfx('tap')
        onClick?.(e)
      }}
      {...rest}
    >
      {children}
    </button>
  )
}

export function SpeakerButton({ url, size = 64, auto = false, className = '' }: { url: string | null | undefined; size?: number; auto?: boolean; className?: string }) {
  const [playing, setPlaying] = useState(false)
  void auto
  return (
    <motion.button
      type="button"
      aria-label="播放读音"
      whileTap={{ scale: 0.9 }}
      onClick={async () => {
        if (!url) return
        setPlaying(true)
        await play(url)
        setPlaying(false)
      }}
      className={`btn bg-sky inline-flex items-center justify-center !p-0 ${className}`}
      style={{ width: size, height: size }}
    >
      <motion.svg
        viewBox="0 0 24 24"
        width={size * 0.5}
        height={size * 0.5}
        animate={playing ? { scale: [1, 1.15, 1] } : { scale: 1 }}
        transition={{ duration: 0.5, repeat: playing ? Infinity : 0 }}
      >
        <path d="M4 9v6h4l5 4V5L8 9H4z" fill="#2B2A4C" />
        <path d="M16 8.5a5 5 0 0 1 0 7" stroke="#2B2A4C" strokeWidth="2.2" fill="none" strokeLinecap="round" />
        <path d="M18.5 6a8.5 8.5 0 0 1 0 12" stroke="#2B2A4C" strokeWidth="2.2" fill="none" strokeLinecap="round" opacity={playing ? 1 : 0.5} />
      </motion.svg>
    </motion.button>
  )
}

/** Burst of stars around the centre — the default "correct!" flourish. */
export function StarBurst({ show, count = 10 }: { show: boolean; count?: number }) {
  return (
    <AnimatePresence>
      {show && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible z-50">
          {Array.from({ length: count }).map((_, i) => {
            const angle = (i / count) * Math.PI * 2
            const dist = 120 + (i % 3) * 30
            return (
              <motion.span
                key={i}
                className="absolute text-4xl"
                initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
                animate={{ x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, scale: [0, 1.3, 1], opacity: [1, 1, 0], rotate: 180 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.9, ease: 'easeOut' }}
              >
                {i % 2 ? <StarShape size={34} /> : <Icon name="sparkle" size={28} className="text-sun" />}
              </motion.span>
            )
          })}
        </div>
      )}
    </AnimatePresence>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`sticker p-6 ${className}`}>{children}</div>
}

export function Pill({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border-2 border-[var(--line)] px-3 py-1 text-base font-display ${className}`}>{children}</span>
}

/** Instruction line shown at the top of each activity, in Chinese. */
export function Prompt({ children }: { children: ReactNode }) {
  return (
    <motion.p initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="text-center text-2xl font-display text-ink-soft mb-4">
      {children}
    </motion.p>
  )
}

/** Shake wrapper: re-shakes whenever `trigger` changes (gentle wrong-answer feedback, no red X). */
export function Shake({ trigger, children, className = '' }: { trigger: number; children: ReactNode; className?: string }) {
  const controls = useAnimationControls()
  useEffect(() => {
    if (trigger) void controls.start({ x: [0, -12, 12, -8, 8, 0], transition: { duration: 0.4 } })
  }, [trigger, controls])
  return (
    <motion.div className={className} animate={controls}>
      {children}
    </motion.div>
  )
}
