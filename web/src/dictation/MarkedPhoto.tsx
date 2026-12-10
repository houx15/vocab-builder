import type { GradedItem } from './mock'
import type { DictationScore } from './grade'
import type { Rect, SheetPhoto } from './marks'

/**
 * The child's own photo, marked like a teacher marks paper (red pen): ✓ after a correctly spelled
 * word, ✗ and the right spelling for a misspelling, a circle around 中文 / 词性 to look at again
 * (never a ✗, design §3.2), a "?" for lines the teacher still checks, and the score + grade written
 * at the top. Tapping a box selects that word.
 */
export function MarkedPhoto({ photo, items, score, selected, onSelect }: { photo: SheetPhoto; items: GradedItem[]; score: DictationScore; selected?: number | null; onSelect?: (n: number) => void }) {
  const { width: W, height: H } = photo
  const px = (r: Rect) => ({ x0: (r[0] / 1000) * W, y0: (r[1] / 1000) * H, x1: (r[2] / 1000) * W, y1: (r[3] / 1000) * H })
  const byN = new Map(items.map((x) => [x.n, x]))
  const sw = W / 260 // pen width scales with the photo

  return (
    <div className="marked-photo" style={{ aspectRatio: `${W} / ${H}` }}>
      <img src={photo.url} alt="你的听写纸（照片）" />
      <svg viewBox={`0 0 ${W} ${H}`} className="marked-overlay" aria-hidden="true">
        <text x={W - W * 0.04} y={H * 0.045 + W * 0.03} textAnchor="end" className="pen-text" fontSize={W * 0.055} data-mark="score">
          {score.correct}/{score.total}{score.grade ? `  ${score.grade.letter || score.grade.label}` : ''}
        </text>
        {photo.answers.map((a) => {
          const x = byN.get(a.n)
          if (!x) return null
          const en = px(a.en), zh = px(a.zh), pos = px(a.pos), box = px(a.box)
          const h = en.y1 - en.y0
          return (
            <g key={a.n} className="mark-group" data-selected={selected === a.n || undefined}>
              {/* tap target: the whole box */}
              <rect x={box.x0} y={box.y0} width={box.x1 - box.x0} height={box.y1 - box.y0} className="mark-hit" onClick={() => onSelect?.(a.n)} />
              {x.spelling === 'correct' && (
                <path data-mark="tick" className="pen" strokeWidth={sw} d={`M${en.x1 + h * 0.1} ${en.y0 + h * 0.55} l${h * 0.25} ${h * 0.3} l${h * 0.5} ${-h * 0.75}`} />
              )}
              {(x.spelling === 'wrong' || x.spelling === 'blank') && (
                <>
                  <path data-mark="cross" className="pen" strokeWidth={sw} d={`M${en.x1 + h * 0.05} ${en.y0 + h * 0.15} l${h * 0.55} ${h * 0.6} M${en.x1 + h * 0.6} ${en.y0 + h * 0.15} l${-h * 0.55} ${h * 0.6}`} />
                  <text x={(en.x0 + en.x1) / 2} y={en.y0 - h * 0.12} textAnchor="middle" className="pen-text" fontSize={h * 0.62} data-mark="fix">{x.text}</text>
                </>
              )}
              {x.spelling === 'unclear' && (
                <>
                  <ellipse data-mark="pending" className="pen pen-pending" strokeWidth={sw * 0.8} cx={(en.x0 + en.x1) / 2} cy={(en.y0 + en.y1) / 2} rx={(en.x1 - en.x0) / 2 + h * 0.2} ry={h * 0.62} />
                  <text x={en.x1 + h * 0.35} y={en.y0 + h * 0.6} className="pen-text pen-pending-text" fontSize={h * 0.7}>?</text>
                </>
              )}
              {x.meaning !== 'correct' && <Circle r={zh} sw={sw} kind="zh" answer={x.meaning === 'blank' ? x.zh : null} />}
              {x.pos !== 'correct' && <Circle r={pos} sw={sw} kind="pos" answer={x.pos === 'blank' ? x.posKey : null} />}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function Circle({ r, sw, kind, answer }: { r: { x0: number; y0: number; x1: number; y1: number }; sw: number; kind: 'zh' | 'pos'; answer: string | null }) {
  const h = r.y1 - r.y0
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2
  return (
    <>
      <ellipse data-mark="circle" data-field={kind} className="pen" strokeWidth={sw} cx={cx} cy={cy} rx={(r.x1 - r.x0) / 2 + h * 0.15} ry={h * 0.62} transform={`rotate(-4 ${cx} ${cy})`} />
      {/* an empty answer: the book's answer is written inside the circle */}
      {answer && <text x={cx} y={cy + h * 0.22} textAnchor="middle" className="pen-text" fontSize={h * 0.55}>{answer}</text>}
    </>
  )
}
