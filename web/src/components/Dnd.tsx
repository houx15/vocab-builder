import { motion } from 'motion/react'
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'

/**
 * Minimal drag & drop on top of Motion's pointer-event drag (mouse + touch, spec 9.6).
 * A tile can also be tapped: the parent then places it into the next empty slot —
 * easier for small hands than dragging, and keeps the activity usable with a mouse.
 */
type Registry = Map<string, HTMLElement>
const Ctx = createContext<Registry | null>(null)

export function DndArea({ children, className = '' }: { children: ReactNode; className?: string }) {
  const reg = useRef<Registry>(new Map())
  return (
    <Ctx.Provider value={reg.current}>
      <div className={className}>{children}</div>
    </Ctx.Provider>
  )
}

export function DropSlot({ id, children, className = '', active }: { id: string; children?: ReactNode; className?: string; active?: boolean }) {
  const reg = useContext(Ctx)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!reg || !el) return
    reg.set(id, el)
    return () => {
      reg.delete(id)
    }
  }, [reg, id])
  return (
    <motion.div
      ref={ref}
      animate={active ? { scale: [1, 1.06, 1] } : {}}
      transition={{ duration: 1, repeat: active ? Infinity : 0 }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

function slotAt(reg: Registry, x: number, y: number): string | null {
  let best: string | null = null
  let bestDist = Infinity
  for (const [id, el] of reg) {
    const r = el.getBoundingClientRect()
    const pad = 24 // generous hit area for children
    if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) {
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2))
      if (d < bestDist) {
        bestDist = d
        best = id
      }
    }
  }
  return best
}

export function DragTile({
  children,
  onDrop,
  onTap,
  disabled,
  glow,
  className = '',
  qaNext,
}: {
  children: ReactNode
  /** Called with the slot id the tile was released over (or null). */
  onDrop: (slotId: string | null) => void
  onTap?: () => void
  disabled?: boolean
  glow?: boolean
  className?: string
  /** e2e hook: this tile is what a child who knows the answer taps next. */
  qaNext?: boolean
}) {
  const reg = useContext(Ctx)
  return (
    <motion.div
      data-qa-next={(qaNext && !disabled) || undefined}
      drag={!disabled}
      dragSnapToOrigin
      dragElastic={0.9}
      dragMomentum={false}
      whileDrag={{ scale: 1.12, zIndex: 40, cursor: 'grabbing' }}
      onTap={() => !disabled && onTap?.()}
      onDragEnd={(e) => {
        const pe = e as PointerEvent
        onDrop(reg ? slotAt(reg, pe.clientX, pe.clientY) : null)
      }}
      animate={glow ? { filter: ['drop-shadow(0 0 0px #ffd23f)', 'drop-shadow(0 0 14px #ffd23f)', 'drop-shadow(0 0 0px #ffd23f)'] } : { filter: 'none' }}
      transition={{ duration: 1.2, repeat: glow ? Infinity : 0 }}
      className={`touch-none cursor-grab relative ${disabled ? 'opacity-40' : ''} ${className}`}
    >
      {children}
    </motion.div>
  )
}
