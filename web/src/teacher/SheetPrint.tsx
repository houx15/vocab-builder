import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'

// Each unit is handed in separately, in papers of at most 50 words.
function papers(count: number) {
  return Array.from({ length: Math.ceil(count / 50) }, (_, i) => {
    const size = Math.min(count - i * 50, 50)
    return { size, href: `/dictation/sheet?n=${size}&teacher=1` }
  })
}

export function SheetPrint({ count }: { count: number }) {
  return papers(count).map(({ size, href }, i) => (
    <a key={i} className="y-btn y-btn-secondary y-btn-sm inline-flex items-center gap-1"
      target="_blank" rel="noopener" href={href}>
      <Icon name="printer" size={16} />
      打印听写纸{count > 50 ? ` · 第 ${i + 1} 份（${size} 词）` : ''}
    </a>
  ))
}

export function SheetPrintMenu({ groups }: { groups: { label: string; count: number }[] }) {
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const sheets = groups.flatMap(({ label, count }) =>
    papers(count).map(({ size, href }, i) => ({
      href, size, title: `${label} · ${count > 50 ? `第 ${i + 1} 份 ` : ''}${size} 词`,
    })),
  )

  useEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  if (!sheets.length) return null
  if (sheets.length === 1) return <SheetPrint count={sheets[0].size} />
  return (
    <div ref={root} className="relative" onKeyDown={(e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        root.current?.querySelector('button')?.focus()
      }
    }} onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
    }}>
      <button type="button" className="y-btn y-btn-secondary y-btn-sm inline-flex items-center gap-1"
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="printer" size={16} />
        打印听写纸
        <span aria-hidden className="ml-1 mb-1 size-1.5 rotate-45 border-r border-b" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1.5 max-h-60 w-max max-w-[min(16rem,75vw)] overflow-y-auto rounded-xl border border-[var(--line)] bg-card p-1 shadow-lg">
          {sheets.map(({ title, href }, i) => (
            <a key={i} href={href} target="_blank" rel="noopener" onClick={() => setOpen(false)}
              className="flex min-h-10 items-center rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-[var(--brand-soft)]">
              {title}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
