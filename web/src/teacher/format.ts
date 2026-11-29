import type { UnitProgressStatus, WordStatus } from './types'

export function fmtDate(isoStr: string | null | undefined): string {
  if (!isoStr) return '—'
  const d = new Date(isoStr)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

export function fmtDateFull(isoStr: string | null | undefined): string {
  if (!isoStr) return '—'
  const d = new Date(isoStr)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function fmtDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '—'
  const d = new Date(isoStr)
  return `${fmtDate(isoStr)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function fmtTime(isoStr: string): string {
  const d = new Date(isoStr)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function fmtDuration(ms: number): string {
  if (ms <= 0) return '—'
  if (ms < 60000) return '不到 1 分钟'
  const totalMin = Math.round(ms / 60000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m} 分钟`
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`
}

export function fmtSeconds(ms: number | null | undefined): string {
  if (!ms) return '—'
  return `${(ms / 1000).toFixed(1)} 秒`
}

export function fmtRelative(isoStr: string | null | undefined): string {
  if (!isoStr) return '从未'
  const diff = Date.now() - Date.parse(isoStr)
  const day = 86_400_000
  if (diff < 0) {
    const days = Math.ceil(-diff / day)
    return days <= 1 ? '明天' : `${days} 天后`
  }
  if (diff < 60 * 60_000) return '刚刚'
  if (diff < day) return `${Math.floor(diff / 3_600_000)} 小时前`
  const days = Math.floor(diff / day)
  return days === 1 ? '昨天' : `${days} 天前`
}

export const pct = (ratio: number) => `${Math.round(ratio * 100)}%`

export interface StatusMeta {
  label: string
  short: string
  bg: string
  fg: string
  glyph: string
}

/** Word statuses (spec 6.1). Graduated is shown as mastered (spec 7.1) in a darker shade. */
export const WORD_STATUS: Record<WordStatus, StatusMeta> = {
  not_started: { label: '未学', short: '未学', bg: 'var(--status-not-started)', fg: 'var(--ink-soft)', glyph: '' },
  learning: { label: '学习中', short: '学习中', bg: 'var(--status-learning)', fg: 'var(--ink)', glyph: '·' },
  mastered: { label: '已掌握', short: '已掌握', bg: 'var(--status-mastered)', fg: '#fff', glyph: '✓' },
  graduated: { label: '已掌握（已毕业）', short: '已掌握', bg: 'var(--status-graduated)', fg: '#fff', glyph: '★' },
  dormant: { label: '沉睡', short: '沉睡', bg: 'var(--status-dormant)', fg: 'var(--ink)', glyph: 'z' },
}

export const WORD_STATUS_ORDER: WordStatus[] = ['not_started', 'learning', 'mastered', 'graduated', 'dormant']

export const UNIT_STATUS: Record<UnitProgressStatus, { label: string; cls: string }> = {
  not_started: { label: '未开始', cls: 'bg-[var(--status-not-started)] text-ink-soft' },
  in_progress: { label: '进行中', cls: 'bg-[var(--status-learning)] text-ink' },
  completed: { label: '已完成', cls: 'bg-[var(--status-mastered)] text-white' },
}

export const isPast = (isoStr: string | null | undefined) => !!isoStr && Date.parse(isoStr) < Date.now()

/** Today's local date as YYYY-MM-DD (for <input type="date" min>). */
export function todayInputValue(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A one-character meaning like 一 reads as a dash in small type: quote it. */
export function zhLabel(zh: string): string {
  return [...zh].length === 1 ? `「${zh}」` : zh
}
