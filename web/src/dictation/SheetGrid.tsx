import type { ReactNode } from 'react'

/**
 * The 听写 sheet layout (docs/dictation-design.md §4.1, decided 2026-12-10): numbered boxes, 3 per
 * row; in each box the English word on top, 中文 and 词性 underneath. Used for the printable
 * template, the start-screen sample, the writing hint while listening and the teacher's stand-in
 * photo, so all four always look the same.
 */

export interface SheetBox { n: number; en?: ReactNode; zh?: ReactNode; pos?: ReactNode }

export function SheetGrid({ boxes, variant, columns = 3, className = '', label }: { boxes: SheetBox[]; variant: 'print' | 'hand' | 'hint'; columns?: number; className?: string; label?: string }) {
  return (
    <div className={`sheet-grid sheet-grid-${variant} ${className}`} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} aria-label={label} role={label ? 'img' : undefined}>
      {boxes.map((b) => (
        <div key={b.n} className="sheet-box">
          <span className="sheet-box-n">{b.n}</span>
          <span className="sheet-box-en">{b.en}</span>
          <span className="sheet-box-sub">
            <span className="sheet-box-zh">{b.zh}</span>
            <span className="sheet-box-pos">{b.pos}</span>
          </span>
        </div>
      ))}
    </div>
  )
}
