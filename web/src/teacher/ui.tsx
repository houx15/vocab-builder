import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { UNIT_STATUS, WORD_STATUS } from './format'
import type { UnitProgressStatus, WordStatus } from './types'

/* Teacher-side primitives: same tokens / borders / fonts as the student side, but smaller, calmer, no sfx. */

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'quiet'
const VARIANT: Record<Variant, string> = {
  primary: 'btn bg-grass text-white',
  secondary: 'btn bg-white text-ink',
  danger: 'btn bg-coral text-white',
  ghost: 'btn bg-transparent text-ink !shadow-none border-transparent hover:bg-ink/5',
  quiet: 'rounded-xl text-ink-soft hover:bg-ink/5 hover:text-ink font-display min-h-11 px-3 cursor-pointer disabled:opacity-40 disabled:cursor-default',
}

export function TButton({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  const sz = variant === 'quiet' ? 'text-sm' : size === 'sm' ? 'text-sm px-3' : 'text-base px-5'
  return <button type={type} className={`${VARIANT[variant]} ${sz} inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${className}`} {...rest} />
}

export function Panel({ children, className = '', title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={`sticker ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink/10 px-5 py-3">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold">{title}</h1>
        {subtitle && <div className="mt-1 text-sm text-ink-soft">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export const inputCls =
  'h-11 w-full rounded-xl border border-ink/25 bg-white px-3 text-base text-ink outline-none transition-colors focus:border-[var(--brand)] placeholder:text-ink-soft/60'

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {children(id)}
      {error ? <p className="text-sm text-[#c2410c]">{error}</p> : hint ? <p className="text-xs text-ink-soft">{hint}</p> : null}
    </div>
  )
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${props.className ?? ''}`} />
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key !== 'Tab' || !ref.current) return
      const controls = Array.from(ref.current.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, select:enabled, a[href], [tabindex]'))
        .filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0)
      const first = controls[0]
      const last = controls.at(-1)
      if (!ref.current.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault()
        const target = e.shiftKey ? last : first
        target?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement
    const initial = ref.current?.querySelector<HTMLElement>('button[data-autofocus]') ??
      ref.current?.querySelector<HTMLElement>('input:enabled:not([hidden]), textarea:enabled, select:enabled') ??
      ref.current?.querySelector('button')
    initial?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 print:hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className={`flex max-h-[90vh] w-full flex-col rounded-[20px] border border-[var(--line)] bg-card shadow-[var(--shadow-pop)] ${wide ? 'max-w-4xl' : 'max-w-md'}`}
          >
            <header className="flex items-center justify-between gap-3 border-b-2 border-ink/10 px-5 py-3">
              <h2 id={titleId} className="font-display text-xl font-semibold">{title}</h2>
              <button type="button" aria-label="关闭" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full text-2xl text-ink-soft hover:bg-ink/5">
                ×
              </button>
            </header>
            <div className="overflow-y-auto px-5 py-4">{children}</div>
            {footer && <footer className="flex flex-wrap justify-end gap-2 border-t-2 border-ink/10 px-5 py-3">{footer}</footer>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确定',
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <TButton onClick={onCancel} data-autofocus>
            取消
          </TButton>
          <TButton variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </TButton>
        </>
      }
    >
      <div className="text-base leading-relaxed">{message}</div>
    </Modal>
  )
}

export function UnitStatusPill({ status }: { status: UnitProgressStatus }) {
  const m = UNIT_STATUS[status]
  return <span className={`inline-flex items-center rounded-full border-2 border-ink/15 px-2.5 py-0.5 text-sm font-display ${m.cls}`}>{m.label}</span>
}

export function WordStatusChip({ status, long }: { status: WordStatus; long?: boolean }) {
  const m = WORD_STATUS[status]
  return (
    <span className="inline-flex items-center gap-1 rounded-full border-2 border-ink/15 px-2.5 py-0.5 text-sm font-display" style={{ background: m.bg, color: m.fg }}>
      {m.glyph && <span aria-hidden>{m.glyph}</span>}
      {long ? m.label : m.short}
    </span>
  )
}

export function Notice({ tone = 'info', children, className = '' }: { tone?: 'info' | 'warn' | 'success'; children: ReactNode; className?: string }) {
  const cls = tone === 'warn' ? 'bg-sun/25 border-sun' : tone === 'success' ? 'bg-grass/15 border-grass' : 'bg-sky/15 border-sky'
  return <div className={`rounded-2xl border-2 px-4 py-3 text-sm leading-relaxed ${cls} ${className}`}>{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-5 py-10 text-center text-ink-soft">{children}</div>
}

export function Spinner({ label = '加载中…' }: { label?: string }) {
  return <div className="px-5 py-10 text-center text-ink-soft">{label}</div>
}

/** Stacked bar of counts (completion / word status), calm and static. */
export function StackBar({ parts, className = '' }: { parts: Array<{ value: number; color: string; label: string }>; className?: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0)
  return (
    <div className={`flex h-3 w-full overflow-hidden rounded-full border-2 border-ink/15 bg-[var(--status-not-started)] ${className}`} role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join('，')}>
      {total > 0 && parts.map((p) => p.value > 0 && <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label} ${p.value}`} />)}
    </div>
  )
}

export const thCls = 'px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-soft whitespace-nowrap'
export const tdCls = 'px-4 py-2.5 align-middle'

/** Load error with the server's (Chinese) message. */
export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mx-auto my-8 max-w-md rounded-2xl border-2 border-coral/50 bg-coral/10 px-5 py-4 text-center text-sm">
      <p className="text-[#c2410c]">{message}</p>
      {onRetry && (
        <button type="button" className="mt-2 font-display underline underline-offset-4" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  )
}
