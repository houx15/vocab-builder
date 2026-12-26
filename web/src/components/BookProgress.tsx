import type { components } from '../gen/api'

type Counts = components['schemas']['WordStatusCounts']

/** Words counted as known now (graduated words are shown as mastered, spec 7.1). */
export const masteredOf = (c: Counts) => c.mastered + c.graduated

/**
 * A book's progress (decisions.md #75): one bar, `xx / xxx` = mastered (+ graduated) / words in
 * the book, segmented in the word-status colours so learning and dormant words are visible too.
 * Teacher and student pages use the same bar; `onClick` opens the book's word list.
 */
export function BookProgressBar({ counts, onClick, label, size = 'md' }: { counts: Counts; onClick?: () => void; label?: string; size?: 'md' | 'lg' }) {
  const parts = [
    { key: 'mastered', value: counts.mastered, color: 'var(--status-mastered)', name: '已掌握' },
    { key: 'graduated', value: counts.graduated, color: 'var(--status-graduated)', name: '长期记住' },
    { key: 'learning', value: counts.learning, color: 'var(--status-learning)', name: '巩固中' },
    { key: 'dormant', value: counts.dormant, color: 'var(--status-dormant)', name: '需加强' },
  ]
  const text = `${masteredOf(counts)} / ${counts.total}`
  const aria = `${label ? label + '：' : ''}已掌握 ${masteredOf(counts)} 个词，共 ${counts.total} 个`
  const bar = (
    <span className="flex w-full items-center gap-3">
      <span
        className={`flex ${size === 'lg' ? 'h-5' : 'h-3'} min-w-0 flex-1 overflow-hidden rounded-full border-2 border-ink/15 bg-[var(--status-not-started)]`}
        role="img"
        aria-label={aria}
      >
        {counts.total > 0 &&
          parts.map((p) => p.value > 0 && <span key={p.key} data-part={p.key} style={{ width: `${(p.value / counts.total) * 100}%`, background: p.color }} title={`${p.name} ${p.value}`} />)}
      </span>
      <span className={`shrink-0 font-display tabular-nums ${size === 'lg' ? 'text-lg' : 'text-sm'}`} data-testid="book-progress-text">
        {text}
      </span>
    </span>
  )
  if (!onClick) return bar
  return (
    <button type="button" onClick={onClick} className="w-full rounded-xl text-left hover:opacity-90 focus-visible:outline focus-visible:outline-2" aria-label={`${aria}，查看单词表`}>
      {bar}
    </button>
  )
}
