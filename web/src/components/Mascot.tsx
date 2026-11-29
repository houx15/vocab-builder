import { create } from 'zustand'
import { useAudioActivity } from '../lib/audio'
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


export function Mascot({ size = 120, mood: forced, className = '' }: { size?: number; mood?: Mood; className?: string }) {
  const reaction = useMascot((s) => forced ?? s.mood)
  const nonce = useMascot((s) => forced ? 0 : s.nonce)
  const listening = useAudioActivity((s) => !forced && s.playing)
  const mood = reaction === 'idle' && listening ? 'listen' : reaction

  return (
    <span key={nonce} className={`yaya ${className}`} data-mood={mood} style={{ width: size, height: size }} aria-hidden="true">
      {/* Art is one PNG per mood in /art/yaya (drop-in replaceable by the designer; see the brief §2).
          Motion (float, hop, spin, tip) is CSS on the wrapper. */}
      <img src={`/art/yaya/${mood}.png`} alt="" draggable={false} className="yaya-character block h-full w-full object-contain" />
    </span>
  )
}
