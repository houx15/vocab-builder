import { createPortal } from 'react-dom'
import { tickBox, missingBox } from './ink'
import { Icon } from '../components/Icon'
import { useEffect, useRef, useState } from 'react'
import type { Dictation, Verdict } from '../teacher/dictation'
import { findSheet, type Layout } from '../teacher/sheetGeometry'
import './marked-photo.css'

type Props = {
  tools?: HTMLElement | null
  paper: Dictation
  disabled?: boolean
  onMark?: (index: number, mark: Verdict, resolve?: boolean) => void
  onAppeal?: (index: number, withdraw: boolean) => void
}
const pending: Verdict = { spelling: 'unclear', pos: 'unclear', meaning: 'unclear' }
const labels = { spelling: '拼写', pos: '词性', meaning: '中文' }
const decision = { pending: '申诉中', withdrawn: '已撤回', corrected: '已改正', upheld: '老师已复核' }
type Box = NonNullable<Dictation['boxes']>[string]
function position(box: Box) {
  return { left: box.x / 10 + '%', top: box.y / 10 + '%', width: box.width / 10 + '%', height: box.height / 10 + '%' }
}
export function MarkedPhoto({ tools, paper, disabled, onMark, onAppeal }: Props) {
  const { words, photos = [], verdicts, readings } = paper
  const requested = new URLSearchParams(location.search).get('word')
  const initial = requested !== null && words[Number(requested)] ? Number(requested) : null
  const [page, change] = useState(initial === null ? 0 : (paper.boxes?.[initial]?.page ?? 0))
  const [chosen, select] = useState<number | null>(initial)
  const [original, setOriginal] = useState(false)
  const [zoom, scale] = useState(1)
  const [rotation, rotate] = useState(0)
  const [aspect, ratio] = useState(1)
  const [layout, detect] = useState<Layout>()
  const gesture = useRef({ x: 0, y: 0, moved: false, left: 0, top: 0 })
  const [anchor, place] = useState({ x: 0, y: 0 })
  const dialog = useRef<HTMLDialogElement>(null)
  const [history, remember] = useState<{ i: number; value: Verdict }>()
  const boxes = paper.boxes ?? (Object.fromEntries(layout?.cells ?? []) as Record<string, Box>)
  const sideways = rotation % 2 !== 0
  const word = chosen == null ? null : words[chosen]
  const mark = chosen == null ? pending : (verdicts[chosen] ?? pending)
  const reading = chosen == null ? undefined : readings?.[chosen]
  useEffect(() => {
    if (chosen == null) return
    const d = dialog.current
    if (initial === chosen && !anchor.y) d?.closest('.marked-photo')?.querySelector(`[data-paper-index="${chosen}"]`)?.scrollIntoView({ block: 'center' })
    if (d && !d.open) {
      if (d.showModal) d.showModal()
      else d.open = true
    }
    return () => d?.close?.()
  }, [chosen, initial, anchor.y])
  function open(i: number, el: HTMLElement) {
    const r = el.getBoundingClientRect()
    place({
      x: Math.max(8, Math.min(innerWidth - 300, r.left + r.width / 2 - 140)),
      y: r.bottom + 295 < innerHeight ? r.bottom + 5 : Math.max(6, r.top - 295),
    })
    select(i)
  }
  function update(next: Verdict, resolve = false) {
    if (chosen == null || disabled) return
    if (!resolve && mark.spelling !== 'unclear') remember({ i: chosen, value: mark })
    else remember(undefined)
    onMark?.(chosen, next, resolve)
    select(null)
  }
  const occupied = [...Object.values(boxes), ...(readings ?? []).flatMap(r=>r.sub ? [r.sub] : [])]
  const toolbar = (
          <div className="paper-tools">
            {photos.length > 1 &&
              photos.map((_, i) => (
                <button
                  key={i}
                  aria-pressed={i === page}
                  onClick={() => {
                    change(i)
                    scale(1)
                    rotate(0)
                    detect(undefined)
                  }}
                >
                  第 {i + 1} 张
                </button>
              ))}
            <button aria-label={original ? '批改' : '原图'} aria-pressed={original} onClick={() => setOriginal(!original)}><Icon name="photo-check" size={20}/></button>
            <button aria-label="旋转" title="旋转" onClick={() => rotate((rotation + 1) % 4)}><Icon name="replay" size={20}/></button>
            <button aria-label="缩小" title="缩小" disabled={zoom === 1} onClick={() => scale(zoom - 0.5)}>−</button>
            <button onClick={() => scale(1)}>{zoom * 100}%</button>
            <button aria-label="放大" title="放大" disabled={zoom >= 4} onClick={() => scale(zoom + 0.5)}><Icon name="plus" size={20}/></button>
            {history && (
              <button
                disabled={disabled}
                onClick={() => {
                  onMark?.(history.i, history.value)
                  remember(undefined)
                }}
              >
                撤销
              </button>
            )}
          </div>
  )
  return (
    <div className="marked-photo">
      {photos.length > 0 && (
        <>
          {tools ? createPortal(toolbar,tools) : toolbar}
          <div
            className="paper-pan"
            role="region"
            aria-label="照片查看区"
            onPointerDown={(e) => {
              gesture.current = {
                x: e.clientX,
                y: e.clientY,
                moved: !e.isPrimary,
                left: e.currentTarget.scrollLeft,
                top: e.currentTarget.scrollTop,
              }
            }}
            onPointerMove={(e) => {
              const g = gesture.current
              if (!e.buttons) return
              if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 7) g.moved = true
              if (g.moved && e.pointerType === 'mouse')
                e.currentTarget.scrollTo(g.left + g.x - e.clientX, g.top + g.y - e.clientY)
            }}
            onPointerCancel={() => {
              gesture.current.moved = true
            }}
            onClickCapture={(e) => {
              if (e.detail && gesture.current.moved) e.stopPropagation()
            }}
          >
            <div className="relative" onClick={e=>{if(onAppeal && innerWidth<700 && !(e.target as Element).closest('button')) scale(zoom===1?2:1)}}
              style={{marginInline: 'auto',
              width: `min(${zoom * 100}%, ${zoom * 84 * (sideways ? 1 / aspect : aspect)}dvh)`,
              aspectRatio: sideways ? 1 / aspect : aspect,
            }}>
              <div
                className="paper-surface"
                style={{
                  width: sideways ? aspect * 100 + '%' : '100%',
                  height: sideways ? 100 / aspect + '%' : '100%',
                  transform: `translate(-50%,-50%) rotate(${rotation * 90}deg)`,
                }}
              >
                <img
                  key={page}
                  draggable={false}
                  alt={`听写照片 ${page + 1}`}
                  src={'data:image/jpeg;base64,' + photos[page]}
                  onLoad={(e) => {
                    const img = e.currentTarget
                    ratio(img.naturalWidth / img.naturalHeight)
                    if (!paper.boxes && photos.length === 1) detect(findSheet(img, words.length))
                  }}
                />
                {!original && (
                  <div className="absolute inset-0" style={{ transform: `rotate(${-(layout?.angle ?? 0)}deg)` }}>
                    {words.map((w, i) => {
                      const b = boxes[i]
                      if (!b || b.page !== page) return null
                      const v = verdicts[i] ?? pending,
                        r = readings?.[i]
                      const sub = r?.sub
                      const tick = v.spelling === 'correct' ? tickBox(b,occupied,aspect) : null
                      const missing = v.pos==='blank' || v.meaning==='blank'
                      const detail = missing ? missingBox(b,sub,aspect) : sub
                      const extra = [
                        v.pos !== 'correct' && w.pos ? (v.pos==='blank' ? '漏词性 '+w.pos : '词性') : '',
                        !['close', 'correct'].includes(v.meaning) ? (v.meaning==='blank' ? '漏中文' : '中文') : '',
                      ]
                        .filter(Boolean)
                        .join('·')
                      const unsure = v.spelling === 'unclear'
                      return (
                        <div key={i}>
                          {tick && <svg aria-hidden className="paper-tick" style={position(tick)} viewBox="0 0 24 20" preserveAspectRatio="none">
                            <path d="M2 10 Q5 12 8 17 Q15 9 22 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                          </svg>}
                          <button
                            className="paper-mark"
                            data-paper-index={i}
                            data-result={v.spelling}
                            style={position(b)}
                            aria-label={`第 ${i + 1} 题 ${w.text}`}
                            onClick={(e) => open(i, e.currentTarget)}
                          >
                            {v.spelling !== 'correct' && !unsure ? <em>{w.text}</em> : null}
                            {r?.appeal && <small>{decision[r.appeal]}</small>}
                            {!detail && extra && paper.automatic && <i>{extra}</i>}
                          </button>
                          {detail && extra && paper.automatic && (
                            <button
                              aria-label={`第 ${i + 1} 题 ${extra}`}
                              className="paper-sub"
                              data-unsure={v.pos === 'unclear' || v.meaning === 'unclear'}
                              data-missing={missing} data-after={!!sub} style={position(detail)}
                              onClick={(e) => open(i, e.currentTarget)}
                            >
                              <i style={missing && sub ? { left: (sub.x+sub.width-detail.x+5)/detail.width*100+'%' } : undefined}>{extra}</i>
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
      <div className="paper-loose">
        {words.map((w, i) =>
          boxes[i] && photos[boxes[i].page] ? null : (
            <button key={i} data-paper-index={i} onClick={(e) => open(i, e.currentTarget)}>
              {i + 1}. {w.text}{' '}
              {verdicts[i]?.spelling === 'correct'
                ? '✓'
                : !verdicts[i] || verdicts[i]?.spelling === 'unclear'
                  ? '?'
                  : '×'}
            </button>
          ),
        )}
      </div>
      {word && chosen !== null && (
        <dialog
          ref={dialog}
          className="paper-choice"
          aria-label="核对单词"
          style={anchor.y ? { left: anchor.x, top: anchor.y, margin: 0 } : undefined}
          onCancel={() => select(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) select(null)
          }}
        >
          <section>
            <button className="float-right" aria-label="关闭" onClick={() => select(null)}>
              ×
            </button>
            <strong>
              {chosen + 1}. {word.text}
            </strong>
            <p>
              {word.pos} {word.zh}
            </p>
            {reading && (
              <p className="text-ink-soft">
                识别　{reading.english || '—'} {reading.pos} {reading.chinese}
              </p>
            )}
            {reading?.appeal && <strong>{decision[reading.appeal]}</strong>}
            {onMark ? (
              <>
                {reading?.appeal === 'pending' ? (
                  <div className="paper-options">
                    <button
                      disabled={disabled}
                      onClick={() => update({ ...mark, spelling: 'correct', pos: 'correct', meaning: 'correct' }, true)}
                    >
                      改为正确
                    </button>
                    <button disabled={disabled} onClick={() => update(mark, true)}>
                      维持
                    </button>
                  </div>
                ) : null}
                {(Object.keys(labels) as (keyof Verdict)[]).map((k) => (
                  <div className="paper-options" key={k}>
                    {labels[k]}
                    <button
                      disabled={disabled}
                      aria-pressed={mark[k] === 'correct' || mark[k] === 'close'}
                      onClick={() => update({ ...mark, [k]: 'correct' })}
                    >
                      对
                    </button>
                    <button
                      disabled={disabled}
                      aria-pressed={mark[k] === 'wrong' || mark[k] === 'blank'}
                      onClick={() => update({ ...mark, [k]: 'wrong' })}
                    >
                      错
                    </button>
                  </div>
                ))}
              </>
            ) : (
              <>
                {Object.values(mark).includes('unclear') && <p>待老师确认</p>}
                {paper.automatic && (!reading?.appeal || reading.appeal === 'pending') && (
                  <button
                    disabled={disabled}
                    onClick={() => {
                      onAppeal?.(chosen, reading?.appeal === 'pending')
                      select(null)
                    }}
                  >
                    {reading?.appeal ? '撤回申诉' : '申诉'}
                  </button>
                )}
              </>
            )}
          </section>
        </dialog>
      )}
    </div>
  )
}
