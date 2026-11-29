import type { CompanionId } from '../lib/companion'
import type { Mood } from './Mascot'

const palette = {
  peach: { body: '#F2AC94', shade: '#E88E78', light: '#FBD1B8', blush: '#DF826F' },
  puff: { body: '#F5D991', shade: '#E9BF71', light: '#FFEBC0', blush: '#E5A480' },
  dew: { body: '#9BC9B4', shade: '#75AD9A', light: '#C8E3CF', blush: '#E5AC99' },
}

const body = {
  peach: 'M34 106C30 88 42 66 58 55C67 49 76 46 88 48C99 44 111 46 123 54C141 65 151 85 148 105C145 124 125 134 92 134C58 134 38 125 34 106Z',
  puff: 'M36 105C27 99 27 88 33 81C28 71 35 60 46 59C46 48 57 43 67 47C74 38 85 38 93 43C102 37 116 41 119 47C131 45 139 53 139 62C150 65 155 74 149 83C157 89 154 102 148 107C147 118 136 123 126 122C120 132 110 136 100 131C93 138 78 137 72 131C62 135 51 130 48 123C39 122 33 114 36 105Z',
  dew: 'M31 109C28 97 35 82 46 72C59 60 76 56 95 57C115 56 131 62 141 74C151 84 156 101 148 114C139 129 116 135 91 135C62 135 37 129 31 109Z',
}

export function MascotArt({ companion, mood }: { companion: CompanionId; mood: Mood }) {
  const colors = palette[companion]
  const smiling = mood === 'happy' || mood === 'wave' || mood === 'celebrate'
  const sleeping = mood === 'sleep'
  const eyeX = mood === 'think' ? 4 : 0
  const eyeY = mood === 'think' ? -3 : 0

  return (
    <svg className="yaya-character block h-full w-full" viewBox="0 0 184 164" aria-hidden="true">
      <ellipse cx="92" cy="141" rx="44" ry="5" fill="#526A4B" opacity=".12" />
      {sleeping && <ellipse cx="92" cy="136" rx="52" ry="10" fill="#D9CBE5" />}
      <g className="yaya-body">
        {companion === 'peach' && (
          <g className="yaya-top">
            <path d="M90 51C75 51 61 42 60 30C75 29 87 37 90 47C86 31 94 20 110 17C113 32 104 46 90 51Z" fill="#709467" />
            <path d="M91 47C96 35 101 29 107 23" stroke="#A6BB83" strokeWidth="2" fill="none" strokeLinecap="round" />
          </g>
        )}
        {companion === 'puff' && (
          <path className="yaya-top" d="M77 47C70 38 75 30 79 28C80 35 86 36 90 39C89 29 96 25 101 25C98 31 104 38 110 44C98 43 87 44 77 47Z" fill="#AB94C1" />
        )}
        {companion === 'dew' && (
          <g className="yaya-top">
            <circle cx="107" cy="39" r="10" fill="#ADD4C4" />
            <circle cx="104" cy="36" r="3" fill="#E6F3E6" />
            <circle cx="87" cy="29" r="4" fill="#C8E3D6" />
          </g>
        )}
        <path d={body[companion]} fill={colors.body} />
        <path d="M40 110C52 122 65 128 91 128C114 128 133 122 144 111C136 126 117 133 92 133C67 133 48 126 40 110Z" fill={colors.shade} opacity=".55" />
        <path d="M48 83C54 70 68 62 77 64C82 66 77 71 72 73C60 78 58 84 52 86C49 87 47 86 48 83Z" fill={colors.light} opacity=".84" />
        {companion === 'puff' && (
          <path d="M53 112q4 5 10 5m51 3q6 1 10-4m-10-58q5 0 9 4" fill="none" stroke={colors.shade} strokeWidth="2" strokeLinecap="round" />
        )}
        <ellipse cx="64" cy="104" rx="9" ry="4.8" fill={colors.blush} opacity=".7" />
        <ellipse cx="119" cy="104" rx="9" ry="4.8" fill={colors.blush} opacity=".7" />
        <g className="yaya-eyes" fill="#39403A" stroke="#39403A" strokeLinecap="round" strokeWidth="2.6">
          {smiling || sleeping ? (
            <path d={sleeping ? 'M73 95q4 5 8 0m22 0q4 5 8 0' : 'M73 98q4-7 8 0m22 0q4-7 8 0'} fill="none" />
          ) : (
            <g transform={`translate(${eyeX} ${eyeY})`} stroke="none">
              <ellipse cx="77" cy="95" rx="3.4" ry={mood === 'listen' ? 4.7 : 4} />
              <ellipse cx="107" cy="95" rx="3.4" ry={mood === 'listen' ? 4.7 : 4} />
            </g>
          )}
        </g>
        <path d={smiling ? 'M87 103q5 8 10 0z' : 'M89 103q3 3 6 0'} fill={smiling ? '#39403A' : 'none'} stroke="#39403A" strokeWidth="1.9" strokeLinecap="round" />
      </g>
      <g className="yaya-sparks" strokeLinecap="round" strokeLinejoin="round">
        {mood === 'celebrate' && <path d="M28 38q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11m125-9q1 9 10 10-9 1-10 10-1-9-10-10 9-1 10-10" fill="#DCA84A" />}
        {mood === 'encourage' && <path d="M146 36q-7-7-11 0c-3 5 5 10 11 14 6-4 14-9 11-14q-4-7-11 0" fill="#DC9C93" />}
        {mood === 'think' && <path d="M134 49h.1m11-11h.1m13-8h.1" stroke="#A28BB8" strokeWidth="6" />}
        {mood === 'listen' && <path d="M154 71V48l10-3v7m-10 19c-1 5-8 7-10 3s4-7 10-7" fill="none" stroke="#528572" strokeWidth="2.6" />}
        {sleeping && <path d="M133 53h9l-9 10h9m5-29h11l-11 12h11" fill="none" stroke="#A28BB8" strokeWidth="2.4" />}
      </g>
    </svg>
  )
}
