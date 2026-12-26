import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/**
 * Shared design primitives for the redesigned teacher and pupil workspaces.
 * Grounded elevation, single-family icons, tabular numbers, reduced-motion aware.
 */

export type ModuleKey = 'read' | 'learn' | 'dictate'

export const MODULE_META: Record<ModuleKey, { label: string; icon: IconName }> = {
  read: { label: '点读', icon: 'mod-read' },
  learn: { label: '单词', icon: 'mod-learn' },
  dictate: { label: '听写', icon: 'mod-dictate' },
}

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'danger' | 'quiet'

export function ActionButton({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' }) {
  return (
    <button
      type={type}
      className={`y-btn y-btn-${variant} y-btn-${size} ${className}`}
      {...rest}
    />
  )
}

export type ChipTone = 'done' | 'prog' | 'warn' | 'idle' | 'brand' | 'neutral'

export function StatusChip({
  tone = 'idle',
  icon,
  children,
  className = '',
}: {
  tone?: ChipTone
  icon?: IconName
  children: ReactNode
  className?: string
}) {
  return (
    <span className={`y-chip y-chip-${tone} ${className}`}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  )
}

export function ModuleChip({
  module,
  tone = 'brand',
  detail,
  className = '',
}: {
  module: ModuleKey
  tone?: ChipTone
  detail?: ReactNode
  className?: string
}) {
  const meta = MODULE_META[module]
  return (
    <span className={`y-mod-chip y-chip-${tone} ${className}`}>
      <Icon name={meta.icon} size={13} />
      <span>{meta.label}</span>
      {detail != null && <span className="tabular-nums">{detail}</span>}
    </span>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = '',
}: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: ReactNode }>
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div role="tablist" aria-label={label} className={`y-seg ${className}`}>
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`y-seg-item ${active ? 'active' : ''}`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function FilterChip({
  active,
  onClick,
  children,
  count,
  className = '',
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
  count?: number
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`y-filter-chip ${active ? 'active' : ''} ${className}`}
    >
      <span className="min-w-0 truncate">{children}</span>
      {count != null && <span className="y-filter-count shrink-0 tabular-nums">{count}</span>}
    </button>
  )
}

export function ProgressBar({
  done,
  inProgress = 0,
  total,
  label,
  className = '',
}: {
  done: number
  inProgress?: number
  total: number
  label?: string
  className?: string
}) {
  const reduced = useReducedMotion()
  const donePct = total > 0 ? Math.min(100, (done / total) * 100) : 0
  const progPct = total > 0 ? Math.min(100 - donePct, (inProgress / total) * 100) : 0
  return (
    <div
      className={`y-bar ${className}`}
      role="progressbar"
      aria-label={label ?? '完成进度'}
      aria-valuemin={0}
      aria-valuemax={Math.max(total, 1)}
      aria-valuenow={done}
    >
      {donePct > 0 && (
        <motion.div
          className="y-bar-done"
          initial={reduced ? false : { width: 0 }}
          animate={{ width: `${donePct}%` }}
          transition={{ duration: reduced ? 0 : 0.42, ease: [0.22, 1, 0.36, 1] }}
        />
      )}
      {progPct > 0 && (
        <motion.div
          className="y-bar-prog"
          initial={reduced ? false : { width: 0 }}
          animate={{ width: `${progPct}%` }}
          transition={{ duration: reduced ? 0 : 0.42, delay: reduced ? 0 : 0.06, ease: [0.22, 1, 0.36, 1] }}
        />
      )}
    </div>
  )
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  actions,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const reduced = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const first = ref.current?.querySelector<HTMLElement>('button:enabled, input:enabled, a[href]')
    first?.focus({ preventScroll: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="y-drawer-backdrop print:hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.16 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.aside
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="y-drawer-panel"
            initial={reduced ? { opacity: 0 } : { x: 40, opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { x: 40, opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className="y-drawer-head">
              <div className="min-w-0">
                <h2 id={titleId} className="truncate text-lg font-bold text-ink">{title}</h2>
                {subtitle && <div className="mt-0.5 text-xs text-[var(--ink-soft)]">{subtitle}</div>}
              </div>
              <div className="flex items-center gap-2">
                {actions}
                <button type="button" aria-label="关闭" onClick={onClose} className="y-icon-close">
                  ×
                </button>
              </div>
            </header>
            <div className="y-drawer-body">{children}</div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function DataTable({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`y-table-wrap ${className}`}>
      <table className="y-table">{children}</table>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  detail,
  action,
  className = '',
}: {
  icon?: IconName
  title: ReactNode
  detail?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`y-state y-empty ${className}`}>
      {icon && (
        <span className="y-state-ico">
          <Icon name={icon} size={26} />
        </span>
      )}
      <div className="y-state-title">{title}</div>
      {detail && <div className="y-state-detail">{detail}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function LoadingState({ label = '加载中…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="y-loading" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="y-skeleton" style={{ opacity: 1 - i * 0.18 }} />
      ))}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="y-error">
      <Icon name="alert-dot" size={20} className="text-[var(--terra-ink)]" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <ActionButton size="sm" onClick={onRetry}>
          重试
        </ActionButton>
      )}
    </div>
  )
}
