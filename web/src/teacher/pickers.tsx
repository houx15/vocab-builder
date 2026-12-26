import { GradeGroupedBookOptions, groupBooksByGrade } from '../components/BookPicker'
import type { ContentIndex } from '../gen/content.zod'
import { booksOf } from './data'
import type { Group } from './types'
import { inputCls } from './ui'

/** 册 select. `allowDefault` adds an "unset" option ("" = the textbook's first book). */
export function BookSelect({
  idx,
  value,
  onChange,
  id,
  allowDefault,
  className = '',
}: {
  idx: ContentIndex | null | undefined
  value: string
  onChange: (bookId: string) => void
  id?: string
  allowDefault?: boolean
  className?: string
}) {
  const books = booksOf(idx)
  return (
    <select id={id} className={`${inputCls} max-w-full ${className}`} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowDefault && <option value="">默认（{books[0]?.name ?? '第一册'}）</option>}
      <GradeGroupedBookOptions books={books} />
    </select>
  )
}

/** Unit select grouped by 册. */
export function UnitSelect({ idx, value, onChange, id, className = '' }: { idx: ContentIndex | null | undefined; value: string; onChange: (unitId: string) => void; id?: string; className?: string }) {
  const units = idx?.units ?? []
  return (
    <select id={id} className={`${inputCls} ${className}`} value={value} onChange={(e) => onChange(e.target.value)}>
      {booksOf(idx).map((b) => (
        <optgroup key={b.id} label={b.name}>
          {units
            .filter((u) => u.book.id === b.id)
            .map((u) => (
              <option key={u.unit.id} value={u.unit.id}>
                {u.unit.title}（{u.wordCount} 词）
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  )
}

/** Toggle chips for choosing groups. */
export function GroupChips({ groups, value, onChange, emptyHint }: { groups: Group[]; value: string[]; onChange: (ids: string[]) => void; emptyHint?: string }) {
  if (groups.length === 0) return <p className="text-xs text-ink-soft">{emptyHint ?? '还没有分组（可以在学生页新建）。'}</p>
  return (
    <div className="flex flex-wrap gap-2">
      {groups.map((g) => {
        const on = value.includes(g.id)
        return (
          <button
            key={g.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== g.id) : [...value, g.id])}
            className={`min-h-11 max-w-full rounded-xl border-2 px-3 font-display text-sm ${on ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft hover:border-ink/40'}`}
          >
            <span className="block truncate">
              {on ? '✓ ' : ''}
              {g.name}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Small read-only group tags (student list). */
export function GroupTags({ groups, ids }: { groups: Group[]; ids: string[] }) {
  const names = ids.map((id) => groups.find((g) => g.id === id)?.name).filter(Boolean) as string[]
  if (names.length === 0) return <span className="text-ink-soft">—</span>
  return (
    <span className="flex flex-wrap gap-1">
      {names.map((n) => (
        <span key={n} className="rounded-full bg-sky/20 px-2 py-0.5 text-xs">
          {n}
        </span>
      ))}
    </span>
  )
}

/** Toggle chips for choosing books (开通的册). Groups cleanly by grade when > 6 books exist. */
export function BookChips({ idx, value, onChange, disabled = [] }: { idx: ContentIndex | null | undefined; value: string[]; onChange: (ids: string[]) => void; disabled?: string[] }) {
  const books = booksOf(idx)
  const { hasGrades, groups } = groupBooksByGrade(books)
  const renderBtn = (b: { id: string; name: string }, label = b.name) => {
    const on = value.includes(b.id) || disabled.includes(b.id)
    const locked = disabled.includes(b.id)
    return (
      <button
        key={b.id}
        type="button"
        aria-pressed={on}
        disabled={locked}
        onClick={() => onChange(value.includes(b.id) ? value.filter((x) => x !== b.id) : [...value, b.id])}
        className={`min-h-9 max-w-full rounded-xl border-2 px-3 font-display text-sm ${on ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft hover:border-ink/40'} ${locked ? 'opacity-60' : ''}`}
        title={locked ? '已开通' : b.name}
      >
        {on ? '✓ ' : ''}
        {label}
      </button>
    )
  }

  if (books.length > 6 && hasGrades) {
    return (
      <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[#faf7ef] p-2 sm:grid-cols-2" role="group" aria-label="选择册">
        {groups.map((g) => (
          <div key={g.key} className="flex items-center justify-between gap-2 rounded-lg bg-card px-2.5 py-1.5">
            <span className="text-xs font-bold text-[var(--ink-soft)]">{g.label}</span>
            <div className="flex gap-1.5">
              {g.books.map((b) => renderBtn(b, b.termLabel))}
            </div>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="选择册">
      {books.map((b) => renderBtn(b))}
    </div>
  )
}

/** Small read-only book tags (student list: 已开通). */
export function BookTags({ idx, ids, current }: { idx: ContentIndex | null | undefined; ids: string[]; current?: string | null }) {
  const books = booksOf(idx).filter((b) => ids.includes(b.id))
  if (books.length === 0) return <span className="text-ink-soft">—</span>
  return (
    <span className="flex flex-wrap gap-1">
      {books.map((b) => (
        <span key={b.id} className={`rounded-full px-2 py-0.5 text-xs ${b.id === current ? 'bg-sun/60 font-semibold' : 'bg-grass/15'}`} title={b.id === current ? '当前册' : undefined}>
          {b.name}
        </span>
      ))}
    </span>
  )
}
