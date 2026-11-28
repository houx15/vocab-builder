import { useEffect, type JSX } from 'react'
import type { Pack, Text } from '../lib/content'
import { stopAudio } from '../lib/audio'
import { T1Circle } from './T1Circle'
import { T2Explain } from './T2Explain'
import { T3Read } from './T3Read'
import { T4Practice } from './T4Practice'

export type TextKind = 'T1' | 'T2' | 'T3' | 'T4'

const KIND_LABEL: Record<TextKind, string> = { T1: '圈词', T2: '重点句', T3: '一起读', T4: '练一练' }

/** One 课文学习 step (spec 5.1–5.4). The unit runner renders one per (text, kind). */
export function TextStep({ pack, text, kind, onDone }: { pack: Pack; text: Text; kind: TextKind; onDone: () => void }): JSX.Element {
  useEffect(() => () => stopAudio(), [])
  const key = `${text.id}-${kind}`
  return (
    <div className="w-full flex flex-col items-center gap-2 px-4">
      <div className="flex items-center gap-2 text-lg font-display text-ink-soft">
        <span className="rounded-full bg-grape text-white px-3 py-0.5">{KIND_LABEL[kind]}</span>
        <span className="font-word">{text.title}</span>
      </div>
      {kind === 'T1' && <T1Circle key={key} pack={pack} text={text} onDone={onDone} />}
      {kind === 'T2' && <T2Explain key={key} pack={pack} text={text} onDone={onDone} />}
      {kind === 'T3' && <T3Read key={key} pack={pack} text={text} onDone={onDone} />}
      {kind === 'T4' && <T4Practice key={key} pack={pack} text={text} onDone={onDone} />}
    </div>
  )
}
