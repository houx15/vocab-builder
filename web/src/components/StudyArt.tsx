const INK = '#2B2A4C'

const SHAPE = 'M27 77 C11 57 25 29 45 29 Q64 13 84 29 C105 27 116 55 102 74 Q95 86 66 87 Q37 89 27 77Z'

const BUDDIES = {
  the: { shape: 'M27 77 C15 67 19 43 28 35 Q29 18 44 20 Q51 20 53 29 Q64 23 76 29 Q81 15 93 20 Q108 25 104 41 Q118 55 102 74 Q95 86 66 87 Q37 89 27 77Z', color: '#79C6C0', pale: '#DCF4E9', letters: 'M31 34v29q0 9 8 9h4m-21-21h23m13-17v38m0-9q0-12 9-12t9 10v11m13-11h18q0-11-9-10-9 0-9 11 0 13 16 10' },
  said: { shape: 'M27 77 C10 61 23 28 45 27 Q68 17 91 27 C113 32 121 60 100 76 L105 93 Q92 90 84 83 Q75 88 63 87 Q37 89 27 77Z', color: '#F3A282', pale: '#FFE7D6', letters: 'M31 53q-15-6-15 3 0 3 6 5t8 6q0 8-15 4m40-19v20m0-13q-2-9-9-8-8 1-8 11 0 10 7 10 7 0 10-8m15-12v20m0-31h.1m31-7v38m0-13q-2-9-9-8-9 1-9 11 0 10 8 10 7 0 10-8' },
  one: { shape: 'M27 77 Q13 64 25 44 L35 24 Q38 18 45 24 L54 32 L64 17 Q68 12 73 18 L83 31 L95 24 Q101 20 104 28 L110 51 Q119 65 102 77 Q86 88 65 87 Q39 90 27 77Z', color: '#F4CA69', pale: '#FFF1C9', letters: 'M39 51q-10 0-10 11t10 11 10-11-10-11m22 1v20m0-9q0-12 9-12t9 10v11m13-11h18q0-11-9-10-9 0-9 11 0 13 16 10' },
  was: { shape: 'M24 77 Q13 71 19 55 Q12 39 31 33 Q32 20 48 22 Q60 13 73 23 Q91 15 100 33 Q118 36 111 52 Q121 70 103 77 Q94 88 75 85 Q60 94 47 85 Q31 89 24 77Z', color: '#B5A0DF', pale: '#EEE7FF', letters: 'M16 52l6 20 7-15 6 15 7-20m27 0v20m0-13q-2-9-9-8-9 1-9 11 0 10 8 10 7 0 10-8m28-11q-15-6-15 3 0 3 6 5t8 6q0 8-15 4' },
  you: { shape: 'M27 77 C14 63 20 39 38 35 L27 23 Q23 17 30 17 Q46 16 55 28 Q64 22 74 28 Q89 18 102 24 Q107 27 102 31 L96 39 C112 49 114 65 102 76 Q94 86 66 87 Q37 89 27 77Z', color: '#7DBBE7', pale: '#DFF2FB', letters: 'M23 52l9 18m8-18-13 32m34-33q-10 0-10 11t10 11 10-11-10-11m13 1v12q0 9 8 9t9-9m0-12v20' },
}

export function ExceptionBuddy({ word, collected }: { word: string; collected: boolean }) {
  const key = word.toLowerCase()
  const design = Object.hasOwn(BUDDIES, key) ? BUDDIES[key as keyof typeof BUDDIES] : undefined
  return (
    <svg viewBox="0 0 128 112" width="104" height="91" aria-hidden="true">
      {collected && design && (
        <path d="M8 37 Q9 21 27 19 Q54 4 83 16 Q111 14 120 42 Q129 69 115 90 Q102 104 75 101 Q50 109 24 98 Q1 85 8 37Z" fill={design.pale} />
      )}
      <g stroke={INK} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M27 55 Q15 55 10 48 M101 55 Q113 55 118 46 M45 83 Q35 86 37 94 L50 94 M84 83 Q94 86 92 94 L79 94" fill="none" opacity={collected ? 1 : .3} />
        <path d={design?.shape ?? SHAPE} fill={collected ? design?.color ?? '#B5A0DF' : '#CCC4DA'} stroke={collected ? INK : '#CCC4DA'} />
        {collected && (
          <>
            <path d="M32 45 Q38 37 44 36" stroke="#FFF7ED" fill="none" />
            <path d="M51 36h.1m25 0h.1" strokeWidth="6" />
            <path d="M60 36 Q64 40 69 36" fill="none" strokeWidth="2.3" />
            <path d="M43 41h.1m41 0h.1" stroke="#F68E9D" strokeWidth="5" />
            {design && <path d={design.letters} transform="translate(20 15) scale(.72 .84)" strokeWidth="5.8" fill="none" />}
          </>
        )}
      </g>
    </svg>
  )
}

export function StudyArt({ kind, size = 112 }: { kind: 'assignments' | 'offline'; size?: number }) {
  return (
    <svg viewBox="0 0 140 140" width={size} height={size} aria-hidden="true" className="shrink-0">
      <circle cx="70" cy="70" r="62" fill={kind === 'offline' ? '#E5E1F8' : '#E5F1CD'} />
      <g stroke={INK} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        {kind === 'assignments' ? (
          <>
            <path d="M38 85 Q37 75 43 63 L48 47 Q51 40 59 41 L89 42 Q96 42 99 50 L107 86Z" fill="#83BDE2" />
            <path d="M47 74 L48 59 Q48 54 54 54 L84 55 Q92 55 92 61 L94 77Z" fill="#FFFDF2" />
            <path d="M36 76 L53 76 Q56 76 57 80 Q59 85 64 85 H76 Q81 85 83 80 Q84 76 88 76 H103 Q110 76 109 84 L107 102 Q106 108 99 108 H46 Q40 108 39 101Z" fill="#B0D9ED" />
            <path d="M62 94 Q69 99 76 94 M54 91h.1m29 0h.1" fill="none" />
            <path d="M43 38l-3-7m24 5 1-9m17 11 5-6" fill="none" stroke="#62A16E" />
          </>
        ) : (
          <>
            <path d="M44 91 C21 90 19 61 42 57 Q48 35 69 37 Q92 35 99 56 C119 57 124 88 102 92Z" fill="#FFF8F4" />
            <path d="M63 69h.1m18 0h.1" strokeWidth="5" />
            <path d="M68 77 Q72 81 77 77" fill="none" strokeWidth="2.5" />
            <path d="M56 75h.1m32 0h.1" stroke="#EBA0BD" strokeWidth="5" />
            <g transform="translate(80 79)"><circle cx="21" cy="21" r="19" fill="#A3D3E5" /><path d="M12 17q10-8 18 0m-15 4q7-5 12 0m-8 4q3-2 5 0m-3 4h.1m-9-15 17 17" fill="none" strokeWidth="2.1" /></g>
          </>
        )}
      </g>
    </svg>
  )
}
