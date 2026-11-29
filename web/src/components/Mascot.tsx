import { create } from 'zustand'
import { useAudioActivity } from '../lib/audio'
import { useCompanion, type CompanionId } from '../lib/companion'
import { MascotArt } from './MascotArt'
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


export function Mascot({ size = 120, mood: forced, companion, className = '' }: { size?: number; mood?: Mood; companion?: CompanionId; className?: string }) {
  const reaction = useMascot((s) => forced ?? s.mood)
  const nonce = useMascot((s) => forced ? 0 : s.nonce)
  const listening = useAudioActivity((s) => !forced && s.playing)
  const mine = useCompanion()
  const who = companion ?? mine
  const mood = reaction === 'idle' && listening ? 'listen' : reaction

  return (
    <span key={nonce} className={`yaya ${className}`} data-mood={mood} data-companion={who} style={{ width: size, height: size }} aria-hidden="true">
      <MascotArt companion={who} mood={mood} />
    </span>
  )
}
