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

const INK = '#2B2A4C'
const GREEN = '#8BD46E'

export function YayaArt({ mood = 'idle', portrait = false }: { mood?: Mood; portrait?: boolean }) {
  const joyful = mood === 'happy' || mood === 'celebrate'
  const reaching = joyful || mood === 'wave'
  const armLeft = reaching
    ? 'M56 121 C41 125 38 109 38 99 C32 97 26 100 26 107 C25 127 32 143 53 139'
    : 'M58 129 C45 138 37 140 36 150 C39 161 53 157 64 148'
  const armRight = mood === 'encourage'
    ? 'M139 133 Q154 131 155 121 C149 115 151 105 160 104 C168 101 175 107 174 115 Q172 142 147 149'
    : mood === 'listen'
      ? 'M139 133 Q155 125 153 111 C144 109 143 100 150 96 C163 91 173 102 168 116 Q165 141 146 148'
      : mood === 'think'
        ? 'M140 139 Q124 151 114 137 C109 133 104 135 106 141 Q107 157 141 154'
        : joyful
          ? 'M142 125 Q156 127 160 108 C165 99 176 101 174 112 Q173 138 153 142'
          : 'M141 129 C155 137 165 139 164 149 C160 159 150 155 139 149'
  const mouth = joyful || mood === 'wave'
    ? <><path d="M89 135 Q100 140 111 134 C109 152 92 154 89 135Z" fill={INK} /><path d="M94 145 Q101 139 107 144 Q101 150 94 145Z" fill="#F990A1" stroke="none" /></>
    : mood === 'think'
      ? <ellipse cx="102" cy="136" rx="3.3" ry="4" fill={INK} stroke="none" />
      : <path d="M92 135 Q100 142 108 134" fill="none" strokeWidth="3" />
  const eyeX = mood === 'think' ? 3 : mood === 'listen' ? 2 : 0
  const eyeY = mood === 'think' ? -3 : 0

  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={portrait ? '36 20 128 128' : '0 0 200 200'} width="100%" height="100%" aria-hidden="true">
      <g stroke={INK} strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.5">
        {!portrait && <ellipse className="yaya-shadow" cx="101" cy="179" rx="43" ry="7" fill={INK} opacity=".11" stroke="none" />}
        <g className="yaya-character" transform={mood === 'encourage' ? 'rotate(5 100 166)' : undefined}>
          <g className="yaya-leaves" transform={mood === 'listen' ? 'translate(16 -11) scale(.84 1.14)' : undefined}>
            <path d="M100 73 C97 53 80 36 58 37 Q61 65 100 73Z" fill="#72BF63" />
            <path d="M101 75 C101 49 117 31 144 32 C144 54 126 71 101 75Z" fill="#9DDD77" />
            <path d="M103 74 Q113 52 132 43 M98 72 Q87 54 70 47" stroke="#477D53" strokeWidth="2.4" fill="none" />
            <path d="M118 43 Q127 38 134 38" stroke="#DBF6B5" strokeWidth="2.5" fill="none" />
          </g>
          {!portrait && (
            <>
              <path d="M70 161 C60 167 62 178 74 178 Q89 179 92 169 M129 161 C140 167 138 178 126 178 Q111 179 108 169" fill="#71BC61" />
              <path className="yaya-arm" d={armLeft} fill={GREEN} />
              {mood !== 'think' && <path d={armRight} fill={GREEN} />}
            </>
          )}
          <path d="M100 69 C125 68 145 84 152 110 C161 142 143 170 103 172 C63 173 44 152 47 123 C50 96 71 73 100 69Z" fill={GREEN} strokeWidth="4.2" />
          <path d="M50 136 C60 159 86 165 107 163 C129 162 144 154 150 142 C142 162 126 169 103 170 C75 171 58 161 50 136Z" fill="#75BF62" stroke="none" />
          <path d="M59 107 Q65 90 84 83" fill="none" stroke="#DCF4B3" strokeWidth="3.7" />
          <path d="M72 140 C77 126 91 126 101 127 C117 127 128 136 127 147 C125 157 114 162 101 162 C86 163 72 153 72 140Z" fill="#D4EFAE" stroke="none" />
          <g fill="#F4A0A3" stroke="none">
            <ellipse cx="69" cy="132" rx="9" ry="5.1" transform="rotate(-11 69 132)" />
            <ellipse cx="131" cy="131" rx="9" ry="5.1" transform="rotate(11 131 131)" />
          </g>
          <path d="M65 133l1 -2m4 2 1-2m58 1 1-2m4 2 1-2" stroke="#CB6B80" strokeWidth="1.3" />
          {joyful || mood === 'sleep' ? (
            <path d={joyful ? 'M73 118 Q80 108 88 117 M112 117 Q120 107 128 117' : 'M72 116 Q80 124 88 116 M112 116 Q120 124 128 116'} fill="none" />
          ) : (
            <g className="yaya-eyes" stroke="none">
              {[80, 120].map((x) => (
                <g key={x} transform={`translate(${x + eyeX} ${115 + eyeY})`}>
                  <ellipse rx="7.4" ry="8.9" fill={INK} />
                  <circle cx="-2.1" cy="-3.1" r="2.5" fill="#FFFEF7" />
                  <circle cx="2.9" cy="2.8" r="1" fill="#C0ABD6" />
                </g>
              ))}
            </g>
          )}
          {mouth}
          {!portrait && mood === 'think' && <path d={armRight} fill={GREEN} />}
        </g>
        {!portrait && mood === 'celebrate' && (
          <g className="yaya-sparks" strokeWidth="2.6">
            <path d="M23 48 Q27 61 38 63 Q27 65 23 77 Q21 66 10 63 Q20 60 23 48Z" fill="#FFC851" />
            <path d="M163 44 Q168 56 179 57 Q169 61 167 72 Q164 62 153 59 Q162 56 163 44Z" fill="#FFACC0" />
            <path d="M181 83 Q183 91 191 93 Q184 96 182 103 Q178 96 172 94 Q179 91 181 83Z" fill="#82D5ED" />
            <path d="M23 87l-7 6m130-67 4-7m-93 12-4-7" fill="none" />
          </g>
        )}
        {!portrait && mood === 'wave' && <path d="M23 83 Q26 79 31 79 M18 94 Q14 88 16 83" fill="none" stroke="#69AE78" strokeWidth="3" />}
        {!portrait && mood === 'encourage' && <path d="M155 94l2-7m10 9 6-6m3 15 7-2" fill="none" stroke="#9464BF" strokeWidth="3" />}
        {!portrait && mood === 'think' && <g fill="#C6B2EA" strokeWidth="2.1"><circle cx="152" cy="78" r="3" /><circle cx="161" cy="70" r="4" /><circle cx="174" cy="61" r="5.5" /></g>}
        {!portrait && mood === 'listen' && <path d="M175 89 Q183 94 183 102 M181 82 Q193 89 193 100" fill="none" stroke="#6B98BE" strokeWidth="2.8" />}
        {!portrait && mood === 'sleep' && <path d="M147 70h9l-8 9h9m5-27h13l-11 12h13" fill="none" stroke="#7959B4" strokeWidth="2.8" />}
      </g>
    </svg>
  )
}

export function Mascot({ size = 120, mood: forced, className = '' }: { size?: number; mood?: Mood; className?: string }) {
  const reaction = useMascot((s) => forced ?? s.mood)
  const nonce = useMascot((s) => forced ? 0 : s.nonce)
  const listening = useAudioActivity((s) => !forced && s.playing)
  const mood = reaction === 'idle' && listening ? 'listen' : reaction

  return (
    <span key={nonce} className={`yaya ${className}`} data-mood={mood} style={{ width: size, height: size }} aria-hidden="true">
      <YayaArt mood={mood} />
    </span>
  )
}
