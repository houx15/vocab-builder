import { create } from 'zustand'
import { useAudioActivity } from '../lib/audio'
import { useSession } from '../lib/session'
import { isSproutKind, lessonPoseUrl, type LessonPose, type SproutKind } from '../lib/sprout'
import './mascot.css'

export type Mood = 'idle' | 'happy' | 'encourage' | 'think' | 'wave' | 'celebrate' | 'listen' | 'sleep'

interface MascotState {
  mood: Mood
  nonce: number
  react: (m: Mood, ms?: number) => void
}

let timer: ReturnType<typeof setTimeout> | undefined
export const useMascot = create<MascotState>((set) => ({
  mood: 'idle',
  nonce: 0,
  react: (mood, ms = 1050) => {
    clearTimeout(timer)
    set((s) => ({ mood, nonce: s.nonce + 1 }))
    if (mood !== 'idle') timer = setTimeout(() => set({ mood: 'idle' }), ms)
  },
}))

export const mascotHappy = () => useMascot.getState().react('happy')
export const mascotEncourage = () => useMascot.getState().react('encourage')

function poseForMood(mood: Mood): LessonPose {
  if (mood === 'encourage' || mood === 'sleep') return 'comfort'
  if (mood === 'think' || mood === 'listen') return 'think'
  return 'glad'
}

/**
 * In-lesson companion rendered with the pupil's own chosen sprout in three small painted poses:
 * glad (idle / happy / celebrate / wave), think (think / listen), comfort (encourage / sleep).
 */
export function Mascot({
  size = 120,
  mood: forced,
  sprout,
  className = '',
}: {
  size?: number
  mood?: Mood
  sprout?: SproutKind
  className?: string
}) {
  const reaction = useMascot((s) => forced ?? s.mood)
  const nonce = useMascot((s) => (forced ? 0 : s.nonce))
  const listening = useAudioActivity((s) => !forced && s.playing)
  const mine = useSession((s) => (isSproutKind(s.garden?.sproutKind) ? s.garden.sproutKind : 'sprout2'))
  const kind: SproutKind = sprout ?? mine
  const mood = reaction === 'idle' && listening ? 'listen' : reaction
  const pose = poseForMood(mood)

  return (
    <span
      key={nonce}
      className={`yaya ${className}`}
      data-mood={mood}
      data-sprout={kind}
      data-pose={pose}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={lessonPoseUrl(kind, pose)}
        alt=""
        width={size}
        height={size}
        className="h-full w-full object-contain select-none"
        draggable={false}
      />
    </span>
  )
}
