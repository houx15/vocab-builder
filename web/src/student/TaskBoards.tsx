import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import './boards.css'

const modules = ['read', 'learn', 'dictate'] as const
type Part = typeof modules[number]
const names = { read: '点读', learn: '单词', dictate: '听写' }

export interface Board {
  part: Part
  detail?: string
  done?: boolean
  started?: boolean
  progress?: number
  open?: () => void
  disabled?: boolean
}

function Celebration({ id }: { id: string }) {
  const [play] = useState(() => {
    try { return localStorage.getItem(id) !== '1' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem(id, '1') } catch { /* unavailable */ }
  }, [id])
  return play ? <span hidden data-celebrate /> : null
}

/** The preview shares artwork and order but contains no interactive controls. */
export function TaskBoards({ boards, celebration, preview = false }: {
  boards: Board[]; celebration?: string; preview?: boolean
}) {
  const ordered = modules.flatMap(part => boards.filter(b => b.part === part))
  const next = ordered.find(b => !b.done)
  return <div className={preview ? 'task-boards board-preview' : 'task-boards'} data-count={ordered.length}>
    {!preview && celebration && !next && ordered.length === 3 && <Celebration key={celebration} id={celebration} />}
    {ordered.map((b, i) => {
      const action = next === b ? b.started ? '继续' : '开始' : ''
      const title = names[b.part]
      const props = { className: 'task-board', 'data-module': b.part, 'data-state': b.done ? 'done' : action ? 'next' : 'later' }
      const body = <>
        <span className="board-art"><img alt="" src={'/art/home/board-' + (b.part === 'learn' ? 'words' : b.part) + '.webp'} /></span>
        <span className="board-copy">
          <strong>{title}</strong>
          {b.detail && <span>{b.detail}</span>}
          {!b.done && b.progress != null && b.progress > 0 && <span className="board-meter"><span style={{width: Math.min(b.progress * 100, 100) + '%'}} /></span>}
          {b.done ? <span className="board-check"><Icon name="check" size={25} /></span> :
            action ? <span className="board-action">{action}</span> : <span className="board-arrow"><Icon name="arrow-right" size={18} /></span>}
        </span>
      </>
      return preview ? <div key={i} {...props}>{body}</div> :
        <button key={i} type="button" {...props} disabled={b.disabled} onClick={b.open}
          aria-label={[title,b.detail,b.done ? '再次打开' : action].filter(Boolean).join(' ')}>{body}</button>
    })}
  </div>
}
