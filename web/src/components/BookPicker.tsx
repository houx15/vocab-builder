import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from './Icon'

export interface BookOption {
  id: string
  name: string
}

export interface ParsedBook {
  gradeKey: string
  gradeLabel: string
  shortGrade: string
  termLabel: string
  gradeOrder: number
  termOrder: number
}

const CN_GRADE_ORDER: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
}

const GRADE_CN: Record<number, string> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '七',
  8: '八',
  9: '九',
}

/**
 * Parse standard Chinese grade/term book titles such as "三年级上册", "九年级下册",
 * "三上", "7年级下册". Returns null for non-grade custom book titles.
 */
export function parseBookLabel(name: string): ParsedBook | null {
  const trimmed = name.trim()
  // e.g. "三年级上册", "三年级(上)", "3年级下册", "九年级下"
  const full = /^([一二三四五六七八九1-9])年级\s*[（(]?(上|下)册?[）)]?$/.exec(trimmed)
  if (full) {
    const order = CN_GRADE_ORDER[full[1]]
    const cn = GRADE_CN[order] ?? full[1]
    const term = full[2] === '上' ? '上册' : '下册'
    return {
      gradeKey: `g-${order}`,
      gradeLabel: `${cn}年级`,
      shortGrade: cn,
      termLabel: term,
      gradeOrder: order,
      termOrder: full[2] === '上' ? 0 : 1,
    }
  }
  // Shorthand e.g. "三上", "三下"
  const short = /^([一二三四五六七八九])(上|下)$/.exec(trimmed)
  if (short) {
    const order = CN_GRADE_ORDER[short[1]]
    const cn = GRADE_CN[order] ?? short[1]
    const term = short[2] === '上' ? '上册' : '下册'
    return {
      gradeKey: `g-${order}`,
      gradeLabel: `${cn}年级`,
      shortGrade: cn,
      termLabel: term,
      gradeOrder: order,
      termOrder: short[2] === '上' ? 0 : 1,
    }
  }
  return null
}

export interface BookGradeGroup {
  key: string
  label: string
  gradeOrder: number
  books: Array<BookOption & { termLabel: string; termOrder: number }>
}

/** Group books by grade (一年级..九年级) with 上册 before 下册; unparsed titles go into 其他. */
export function groupBooksByGrade(books: ReadonlyArray<BookOption>): {
  hasGrades: boolean
  groups: BookGradeGroup[]
} {
  const map = new Map<string, BookGradeGroup>()
  let parsedCount = 0

  for (const b of books) {
    const p = parseBookLabel(b.name)
    if (p) {
      parsedCount++
      let g = map.get(p.gradeKey)
      if (!g) {
        g = { key: p.gradeKey, label: p.gradeLabel, gradeOrder: p.gradeOrder, books: [] }
        map.set(p.gradeKey, g)
      }
      g.books.push({ ...b, termLabel: p.termLabel, termOrder: p.termOrder })
    } else {
      let g = map.get('other')
      if (!g) {
        g = { key: 'other', label: '其他', gradeOrder: 99, books: [] }
        map.set('other', g)
      }
      g.books.push({ ...b, termLabel: b.name, termOrder: g.books.length })
    }
  }

  const groups = [...map.values()].sort((a, b) => a.gradeOrder - b.gradeOrder)
  for (const g of groups) {
    g.books.sort((a, b) => a.termOrder - b.termOrder)
  }
  return { hasGrades: parsedCount >= 2, groups }
}

/**
 * Determine which books a set of target students (one class, selected pupils, or whole school)
 * actually use, ordered by currentBookId usage first, then granted access count, then catalog order.
 */
export function recommendBooksForStudents(
  students: ReadonlyArray<{ currentBookId?: string | null; books?: ReadonlyArray<{ bookId: string }> }>,
  books: ReadonlyArray<BookOption>,
): { bookIds: string[]; primaryBookId: string } {
  if (students.length === 0 || books.length === 0) {
    return { bookIds: [], primaryBookId: '' }
  }
  const validIds = new Set(books.map((b) => b.id))
  const orderMap = new Map(books.map((b, i) => [b.id, i]))
  const currentCounts = new Map<string, number>()
  const grantedCounts = new Map<string, number>()

  for (const s of students) {
    const grantedSet = new Set<string>()
    for (const b of s.books ?? []) {
      if (validIds.has(b.bookId)) {
        grantedSet.add(b.bookId)
        grantedCounts.set(b.bookId, (grantedCounts.get(b.bookId) ?? 0) + 1)
      }
    }
    if (s.currentBookId && validIds.has(s.currentBookId)) {
      currentCounts.set(s.currentBookId, (currentCounts.get(s.currentBookId) ?? 0) + 1)
      if (!grantedSet.has(s.currentBookId)) {
        grantedCounts.set(s.currentBookId, (grantedCounts.get(s.currentBookId) ?? 0) + 1)
      }
    }
  }

  const ids = [...grantedCounts.keys()].sort((a, b) => {
    const cd = (currentCounts.get(b) ?? 0) - (currentCounts.get(a) ?? 0)
    if (cd !== 0) return cd
    const gd = (grantedCounts.get(b) ?? 0) - (grantedCounts.get(a) ?? 0)
    if (gd !== 0) return gd
    return (orderMap.get(a) ?? 999) - (orderMap.get(b) ?? 999)
  })

  return { bookIds: ids, primaryBookId: ids[0] ?? '' }
}

/**
 * Reusable `<optgroup>` options for native `<select>` controls so 18-book dropdowns
 * show preferred/class books first and group the rest cleanly by grade.
 */
export function GradeGroupedBookOptions({
  books,
  preferredBookIds = [],
  preferredGroupLabel = '常用教材',
}: {
  books: ReadonlyArray<BookOption>
  preferredBookIds?: ReadonlyArray<string>
  preferredGroupLabel?: string
}) {
  const { hasGrades, groups } = useMemo(() => groupBooksByGrade(books), [books])
  const preferredSet = useMemo(() => new Set(preferredBookIds), [preferredBookIds])
  const preferredBooks = useMemo(
    () => preferredBookIds.map((id) => books.find((b) => b.id === id)).filter((b): b is BookOption => !!b),
    [books, preferredBookIds],
  )
  const restBooks = useMemo(() => books.filter((b) => !preferredSet.has(b.id)), [books, preferredSet])
  const restGrouped = useMemo(() => groupBooksByGrade(restBooks), [restBooks])

  if (books.length <= 6 || !hasGrades) {
    return (
      <>
        {books.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </>
    )
  }

  return (
    <>
      {preferredBooks.length > 0 && (
        <optgroup label={preferredGroupLabel}>
          {preferredBooks.map((b) => (
            <option key={`pref-${b.id}`} value={b.id}>
              {b.name}
            </option>
          ))}
        </optgroup>
      )}
      {(preferredBooks.length > 0 ? restGrouped.groups : groups).map((g) => (
        <optgroup key={g.key} label={g.label}>
          {g.books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}

/**
 * Grade-first, then 上册/下册 book picker designed for 1..18+ books.
 * - Shows class/pupil's books first as one-click pills.
 * - Stays strictly inside its card container at 1440, 1280, 1024, and 390 px (zero horizontal scroll).
 * - Full mouse, touch, and keyboard navigation (Tab, Enter/Space, Arrow keys, Escape).
 */
export function BookPicker({
  books,
  value,
  onChange,
  label = '选择教材',
  preferredBookIds = [],
  preferredLabel = '本班教材',
  preferredBadge = '在用',
  allOptionLabel,
  collapsible = true,
  defaultOpen = false,
  compactThreshold = 4,
  disabled = false,
  className = '',
}: {
  books: ReadonlyArray<BookOption>
  value: string
  onChange: (bookId: string) => void
  label?: string
  preferredBookIds?: ReadonlyArray<string>
  preferredLabel?: string
  preferredBadge?: string
  allOptionLabel?: string
  collapsible?: boolean
  defaultOpen?: boolean
  compactThreshold?: number
  disabled?: boolean
  className?: string
}) {
  const panelId = useId()
  const toggleBtnRef = useRef<HTMLButtonElement>(null)
  const gradeBtnRefs = useRef<Array<HTMLButtonElement | null>>([])

  const { hasGrades, groups } = useMemo(() => groupBooksByGrade(books), [books])
  const preferredSet = useMemo(() => new Set(preferredBookIds), [preferredBookIds])
  const preferredBooks = useMemo(
    () =>
      preferredBookIds
        .map((id) => books.find((b) => b.id === id))
        .filter((b): b is BookOption => !!b)
        .slice(0, 4),
    [books, preferredBookIds],
  )
  const activeBook = books.find((b) => b.id === value) ?? null

  const activeGradeKey = useMemo(() => {
    if (!activeBook) return groups[0]?.key ?? ''
    const hit = groups.find((g) => g.books.some((b) => b.id === activeBook.id))
    return hit?.key ?? groups[0]?.key ?? ''
  }, [activeBook, groups])

  // Track user's explicit expand toggle; if collapsible is false, always open.
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const isOpen = !collapsible ? true : (userOpen ?? (defaultOpen || (preferredBooks.length === 0 && !allOptionLabel)))

  // Track which grade is being inspected inside the panel (defaults to activeBook's grade).
  const [browsedGrade, setBrowsedGrade] = useState<string | null>(null)
  const effectiveGradeKey =
    browsedGrade && groups.some((g) => g.key === browsedGrade) ? browsedGrade : activeGradeKey
  const currentGradeGroup = groups.find((g) => g.key === effectiveGradeKey) ?? groups[0]

  if (books.length === 0) return null

  const pickBook = (bookId: string) => {
    if (books.length > compactThreshold && collapsible && isOpen) {
      setBrowsedGrade(null)
      setUserOpen(false)
      toggleBtnRef.current?.focus()
    }
    if (bookId !== value) onChange(bookId)
  }

  // Small catalog (<= 4 books): clean wrapped pills with zero extra clicks
  if (books.length <= compactThreshold) {
    const ordered = [
      ...preferredBooks,
      ...books.filter((b) => !preferredBooks.some((p) => p.id === b.id)),
    ]
    return (
      <div className={`min-w-0 max-w-full ${className}`} role="group" aria-label={label}>
        <div className="flex flex-wrap items-center gap-1.5">
          {allOptionLabel && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={value === ''}
              onClick={() => pickBook('')}
              className={`inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
                value === ''
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                  : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:bg-[var(--bg-deep)] hover:text-ink'
              }`}
            >
              <span className="truncate">{allOptionLabel}</span>
            </button>
          )}
          {ordered.map((b) => {
            const active = b.id === value
            const isPref = preferredSet.has(b.id)
            return (
              <button
                key={b.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => pickBook(b.id)}
                className={`inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                    : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:bg-[var(--bg-deep)] hover:text-ink'
                }`}
              >
                <span className="truncate">{b.name}</span>
                {isPref && preferredBooks.length < books.length && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                      active ? 'bg-white/20 text-[#fffdf8]' : 'bg-[var(--brand-soft)] text-[var(--brand)]'
                    }`}
                  >
                    {preferredBadge}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  const onGradeKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % groups.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + groups.length) % groups.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = groups.length - 1
    else if (e.key === 'Escape' && collapsible) {
      e.preventDefault()
      setUserOpen(false)
      toggleBtnRef.current?.focus()
      return
    }
    if (next === -1) return
    e.preventDefault()
    setBrowsedGrade(groups[next].key)
    gradeBtnRefs.current[next]?.focus()
  }

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && collapsible) {
      e.preventDefault()
      setUserOpen(false)
      toggleBtnRef.current?.focus()
    }
  }

  // Quick pills shown on top: preferred books first, plus active book if it's outside preferred
  const activeOutsidePreferred = activeBook && !preferredBooks.some((p) => p.id === activeBook.id)
  const toggleText = isOpen
    ? '收起册别'
    : preferredBooks.length > 0 || activeBook
      ? `全部 ${books.length} 册`
      : `选择教材（${books.length} 册）`

  return (
    <div className={`min-w-0 max-w-full ${className}`} role="region" aria-label={label}>
      {/* Row 1: Class/pupil books first + current selection + expand toggle */}
      <div className="flex flex-wrap items-center gap-1.5">
        {allOptionLabel && (
          <button
            type="button"
            disabled={disabled}
            aria-pressed={value === ''}
            onClick={() => pickBook('')}
            className={`inline-flex h-8 max-w-full items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors ${
              value === ''
                ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:bg-[var(--bg-deep)] hover:text-ink'
            }`}
          >
            <span className="truncate">{allOptionLabel}</span>
          </button>
        )}

        {preferredBooks.length > 0 && (
          <span className="text-xs font-semibold text-[var(--ink-muted)]">{preferredLabel}：</span>
        )}

        {preferredBooks.map((b) => {
          const active = b.id === value
          return (
            <button
              key={b.id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => pickBook(b.id)}
              className={`inline-flex h-8 max-w-full items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                  : 'border-[#c8d8be] bg-[#f1f6eb] text-[var(--brand)] hover:bg-[#e5efe0]'
              }`}
            >
              {active && <Icon name="check-circle" size={13} />}
              <span className="truncate">{b.name}</span>
            </button>
          )
        })}

        {activeOutsidePreferred && (
          <span
            className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-[var(--brand)] bg-[var(--brand)] px-3 text-xs font-semibold text-[#fffdf8]"
            aria-current="true"
          >
            <Icon name="book" size={13} />
            <span className="truncate">{activeBook.name}</span>
          </span>
        )}

        {collapsible && (
          <button
            ref={toggleBtnRef}
            type="button"
            aria-disabled={disabled}
            aria-expanded={isOpen}
            aria-controls={panelId}
            onClick={() => {
              if (disabled) return
              setBrowsedGrade(null)
              setUserOpen(!isOpen)
            }}
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors ${
              isOpen
                ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:border-[var(--brand)]/50 hover:text-ink'
            }`}
          >
            <span>{toggleText}</span>
            <span aria-hidden className="text-[10px] leading-none">
              {isOpen ? '▴' : '▾'}
            </span>
          </button>
        )}
      </div>

      {/* Row 2: Grade-first, then 上册 / 下册 inline panel (strictly inside the card!) */}
      {isOpen && (
        <div
          id={panelId}
          onKeyDown={onPanelKeyDown}
          className="mt-2.5 min-w-0 max-w-full rounded-2xl border border-[var(--line)] bg-[#faf7ef] p-3"
        >
          {hasGrades ? (
            <div className="flex flex-col gap-2.5">
              {/* Step A: Grade selector */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] font-semibold text-[var(--ink-muted)]">
                  <span>先选年级</span>
                  {activeBook && (
                    <span className="truncate text-[var(--ink-soft)]">当前：{activeBook.name}</span>
                  )}
                </div>
                <div
                  role="radiogroup"
                  aria-label="选择年级"
                  className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap"
                >
                  {groups.map((g, idx) => {
                    const selectedGrade = g.key === effectiveGradeKey
                    const hasPreferred = g.books.some((b) => preferredSet.has(b.id))
                    const hasCurrent = g.books.some((b) => b.id === value)
                    return (
                      <button
                        key={g.key}
                        ref={(el) => {
                          gradeBtnRefs.current[idx] = el
                        }}
                        type="button"
                        role="radio"
                        aria-checked={selectedGrade}
                        disabled={disabled}
                        onClick={() => setBrowsedGrade(g.key)}
                        onKeyDown={(e) => onGradeKeyDown(e, idx)}
                        className={`relative inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold transition-colors ${
                          selectedGrade
                            ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                            : hasCurrent
                              ? 'border-[var(--brand)]/50 bg-card text-[var(--brand)]'
                              : 'border-[var(--line)] bg-card text-[var(--ink-soft)] hover:border-[var(--line-strong)] hover:text-ink'
                        }`}
                      >
                        <span className="truncate">{g.label}</span>
                        {hasPreferred && (
                          <span
                            aria-hidden
                            title={preferredLabel}
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--leaf)]"
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Step B: Term selector (上册 / 下册) for the chosen grade */}
              {currentGradeGroup && (
                <div className="border-t border-dashed border-[var(--line)] pt-2.5">
                  <div className="mb-1.5 text-[11.5px] font-semibold text-[var(--ink-muted)]">
                    再选{currentGradeGroup.label}册别
                  </div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`${currentGradeGroup.label}册别`}>
                    {currentGradeGroup.books.map((b) => {
                      const active = b.id === value
                      const isPref = preferredSet.has(b.id)
                      return (
                        <button
                          key={b.id}
                          type="button"
                          disabled={disabled}
                          aria-pressed={active}
                          onClick={() => pickBook(b.id)}
                          className={`inline-flex h-9 max-w-full items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors ${
                            active
                              ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                              : 'border-[var(--line-strong)] bg-card text-ink hover:border-[var(--brand)] hover:bg-[var(--brand-soft)]/50'
                          }`}
                        >
                          {active && <Icon name="check-circle" size={14} />}
                          <span className="truncate">{b.name}</span>
                          {isPref && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                                active ? 'bg-white/20 text-[#fffdf8]' : 'bg-[var(--brand-soft)] text-[var(--brand)]'
                              }`}
                            >
                              {preferredBadge}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Fallback when books don't follow Chinese grade naming */
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="全部教材">
              {books.map((b) => {
                const active = b.id === value
                return (
                  <button
                    key={b.id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => pickBook(b.id)}
                    className={`inline-flex h-9 max-w-full items-center gap-1 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]'
                        : 'border-[var(--line-strong)] bg-card text-ink hover:bg-[var(--bg-deep)]'
                    }`}
                  >
                    <span className="truncate">{b.name}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
