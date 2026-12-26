import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BookPicker, groupBooksByGrade, parseBookLabel, recommendBooksForStudents } from './BookPicker'

vi.mock('../teacher/data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../teacher/data')>()
  return {
    ...actual,
    useTasks: vi.fn(),
    useGroups: vi.fn(),
    useStudents: vi.fn(),
    useContentIndex: vi.fn(),
    createTask: vi.fn(),
    invalidate: vi.fn(),
    usePack: vi.fn(() => ({ data: null })),
    useBookAccess: vi.fn(() => ok({ students: [] })),
    changeBookAccess: vi.fn(async () => ({ students: [] })),
    useTeacherBase: () => '/teacher',
  }
})

import * as data from '../teacher/data'
import type { Student } from '../teacher/types'
import { ContentPage } from '../teacher/pages/ContentPage'
import { AssignPage } from '../teacher/pages/AssignPage'

const GRADES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const
const BOOKS_18 = GRADES.flatMap((g, gi) => [
  { id: `b-${gi + 1}a`, name: `${g}年级上册` },
  { id: `b-${gi + 1}b`, name: `${g}年级下册` },
])

function ok<T>(v: T) {
  return { loading: false, error: null, errorStatus: null, fresh: true, data: v }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
})

describe('BookPicker helpers & keyboard navigation', () => {
  it('parses Chinese grade/term labels and groups all 18 books by grade then 上册/下册', () => {
    expect(parseBookLabel('三年级上册')).toMatchObject({ gradeLabel: '三年级', termLabel: '上册', gradeOrder: 3, termOrder: 0 })
    expect(parseBookLabel('九年级下册')).toMatchObject({ gradeLabel: '九年级', termLabel: '下册', gradeOrder: 9, termOrder: 1 })
    expect(parseBookLabel('自然拼读入门')).toBeNull()

    const { hasGrades, groups } = groupBooksByGrade([...BOOKS_18, { id: 'extra', name: '自然拼读入门' }])
    expect(hasGrades).toBe(true)
    expect(groups).toHaveLength(10)
    expect(groups[0].label).toBe('一年级')
    expect(groups[0].books.map((b) => b.name)).toEqual(['一年级上册', '一年级下册'])
    expect(groups[8].label).toBe('九年级')
    expect(groups[9].label).toBe('其他')
  })

  it('ranks target students books by currentBookId first, then granted count', () => {
    const rec = recommendBooksForStudents(
      [
        { currentBookId: 'b-3a', books: [{ bookId: 'b-1a' }, { bookId: 'b-3a' }] },
        { currentBookId: 'b-3a', books: [{ bookId: 'b-3a' }, { bookId: 'b-3b' }] },
        { currentBookId: 'b-3b', books: [{ bookId: 'b-3b' }] },
      ],
      BOOKS_18,
    )
    expect(rec.primaryBookId).toBe('b-3a')
    expect(rec.bookIds.slice(0, 3)).toEqual(['b-3a', 'b-3b', 'b-1a'])
  })

  it('ignores repeated choices in compact, shortcut, term and all-books controls', () => {
    const change = vi.fn()
    const picker = (value: string, books = BOOKS_18) => (
      <BookPicker books={books} value={value} onChange={change} preferredBookIds={['b-1a']} allOptionLabel="全部教材" />
    )
    const { rerender } = render(picker('b-1a', BOOKS_18.slice(0, 2)))
    fireEvent.click(screen.getByRole('button', { pressed: true }))
    rerender(picker('b-1a'))
    fireEvent.click(screen.getByRole('button', { pressed: true }))
    fireEvent.click(screen.getByRole('button', { name: /全部 18 册/ }))
    fireEvent.click(within(screen.getByRole('group', { name: '一年级册别' })).getByRole('button', { pressed: true }))
    expect(screen.queryByRole('radiogroup')).toBeNull()
    rerender(picker(''))
    fireEvent.click(screen.getByRole('button', { name: '全部教材' }))
    expect(change).not.toHaveBeenCalled()
  })

  it('returns keyboard focus to the opener when a term is chosen', () => {
    render(<BookPicker books={BOOKS_18} value="b-1a" onChange={vi.fn()} defaultOpen />)
    const toggle = screen.getByRole('button', { name: /收起册别/ })
    const term = screen.getByRole('button', { name: '一年级下册' })
    term.focus()
    fireEvent.click(term)
    expect(document.activeElement).toBe(toggle)
  })

  it('shows preferred class books first and lets mouse & keyboard reach all 18 books', () => {
    const onChange = vi.fn()
    render(
      <BookPicker
        books={BOOKS_18}
        value="b-3a"
        onChange={onChange}
        preferredBookIds={['b-3a', 'b-3b']}
        preferredLabel="本班教材"
      />,
    )

    // Preferred class books are immediately visible before opening all 18
    expect(screen.getByRole('button', { name: '三年级上册', pressed: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: '三年级下册', pressed: false })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: '选择年级' })).toBeNull()

    // Open all 18 books, move via keyboard End to 九年级, select 九年级下册
    const toggle = screen.getByRole('button', { name: /全部 18 册/ })
    fireEvent.click(toggle)
    const g3 = screen.getByRole('radio', { name: '三年级' })
    fireEvent.keyDown(g3, { key: 'End' })
    expect(screen.getByRole('radio', { name: '九年级' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '九年级下册' }))
    expect(onChange).toHaveBeenCalledWith('b-9b')
  })
})

describe('AssignPage smart class/pupil book defaults and non-destructive class switching', () => {
  const setup18BookAssign = () => {
    vi.mocked(data.useGroups).mockReturnValue(
      ok({
        items: [
          { id: 'g3', name: '三年级演示班', memberCount: 1, createdAt: '' },
          { id: 'g4', name: '四年级提高班', memberCount: 1, createdAt: '' },
        ],
      }),
    )
    const roster = ok<{ items: Student[] }>({
      items: [
        {
          id: 's3a',
          studentNumber: '301',
          displayName: '林小禾',
          textbookId: 'tb1',
          groupIds: ['g3'],
          books: [{ bookId: 'b-3a', grantedAt: '', source: 'teacher' }],
          currentBookId: 'b-3a',
          lastActiveAt: null,
          createdAt: '',
        },
        {
          id: 's4a',
          studentNumber: '401',
          displayName: '张思远',
          textbookId: 'tb1',
          groupIds: ['g4'],
          books: [{ bookId: 'b-4a', grantedAt: '', source: 'teacher' }],
          currentBookId: 'b-4a',
          lastActiveAt: null,
          createdAt: '',
        },
      ],
    })
    vi.mocked(data.useStudents).mockReturnValue(roster)
    vi.mocked(data.useTasks).mockReturnValue(
      ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [], tasks: [] }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '同步教材' },
        units: BOOKS_18.flatMap((b) => [
          { unit: { id: `${b.id}-u1`, title: `${b.name} Unit 1`, order: 1, sticker: '' }, book: b, wordCount: 12, pack: '' },
          { unit: { id: `${b.id}-u2`, title: `${b.name} Unit 2`, order: 2, sticker: '' }, book: b, wordCount: 14, pack: '' },
        ]),
      }),
    )
    return roster.data.items
  }

  it('waits for the roster before offering the default book for authorisation', () => {
    setup18BookAssign()
    vi.mocked(data.useStudents).mockReturnValue({ ...ok(null), fresh: false, loading: true })
    render(<MemoryRouter><ContentPage /></MemoryRouter>)
    expect(screen.getByRole('button', { name: /授权给班级/ }).hasAttribute('disabled')).toBe(true)
  })

  it('pins both the drawer title and the submitted grant through a recommendation change', () => {
    const pupils = setup18BookAssign()
    const { rerender } = render(<MemoryRouter><ContentPage /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /授权给班级/ }))
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: pupils.slice(1) }))
    rerender(<MemoryRouter><ContentPage /></MemoryRouter>)
    expect(screen.getByRole('dialog', { name: '授权《三年级上册》给班级' })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: '全班开通' })[1])
    expect(data.changeBookAccess).toHaveBeenCalledWith({ action: 'grant', bookIds: ['b-3a'], groupId: 'g4' })
  })

  it('uses the preview roster for the chip and blocks publishing until both reads agree', () => {
    setup18BookAssign()
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g3', name: '三年级演示班', memberCount: 2, createdAt: '' }] }))
    const { rerender } = render(<MemoryRouter><AssignPage /></MemoryRouter>)
    expect(screen.getByRole('radio', { name: /三年级演示班.*1 人/ })).toBeTruthy()
    const publish = () => screen.getByRole('button', { name: /发布给三年级演示班（1 人）/ })
    expect(publish().hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '刷新名单' }))
    expect(data.invalidate).toHaveBeenCalledWith('students:all', 'groups')
    expect(data.createTask).not.toHaveBeenCalled()
    setup18BookAssign()
    rerender(<MemoryRouter><AssignPage /></MemoryRouter>)
    expect(publish().hasAttribute('disabled')).toBe(false)
    vi.mocked(data.createTask).mockReturnValueOnce(new Promise(() => {}))
    fireEvent.click(publish())
    expect(data.createTask).toHaveBeenCalledWith(expect.objectContaining({ groupId: 'g3', studentIds: ['s3a'] }))
  })

  it.each(['useStudents', 'useGroups'] as const)('offers retry on %s failure', (hook) => {
    setup18BookAssign()
    vi.mocked(data[hook]).mockReturnValue({ ...ok(null), fresh: false, error: '网络错误', errorStatus: 500 })
    render(<MemoryRouter><AssignPage /></MemoryRouter>)
    expect(screen.getByRole('alert').textContent).toContain('网络错误')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(data.invalidate).toHaveBeenCalledWith('students:all', 'groups')
  })

  it('opens on the active class book (三年级上册) instead of books[0] (一年级上册), and follows class switch before manual edits', () => {
    setup18BookAssign()
    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Opens on 三年级上册 (not 一年级上册)
    expect(screen.getByRole('button', { name: '三年级上册', pressed: true })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /三年级上册 Unit 1/ }).getAttribute('aria-checked')).toBe('true')

    // Switching class before manually touching units smoothly updates to 四年级上册
    fireEvent.click(screen.getByRole('radio', { name: /四年级提高班/ }))
    expect(screen.getByRole('button', { name: '四年级上册', pressed: true })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /四年级上册 Unit 1/ }).getAttribute('aria-checked')).toBe('true')
  })

  it('opens on a single selected pupil book when arriving via ?students=<id>', () => {
    setup18BookAssign()
    render(
      <MemoryRouter initialEntries={['/teacher/assign?students=s4a']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('该生教材：')).toBeTruthy()
    expect(screen.getByRole('button', { name: '四年级上册', pressed: true })).toBeTruthy()
  })

  it('preserves a teacher manual unit choice when switching classes and offers an explicit switch button', () => {
    setup18BookAssign()
    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Teacher manually ticks 三年级上册 Unit 2
    fireEvent.click(screen.getByRole('checkbox', { name: /三年级上册 Unit 2/ }))
    expect(screen.getByRole('checkbox', { name: /三年级上册 Unit 2/ }).getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '三年级上册', pressed: true }))
    expect(screen.getByRole('checkbox', { name: /三年级上册 Unit 2/ }).getAttribute('aria-checked')).toBe('true')

    // Switch to 四年级提高班 -> MUST keep 三年级上册 Unit 2 AND tell the teacher explicitly
    fireEvent.click(screen.getByRole('radio', { name: /四年级提高班/ }))
    expect(screen.getByRole('checkbox', { name: /三年级上册 Unit 2/ }).getAttribute('aria-checked')).toBe('true')
    const notice = screen.getByRole('status')
    expect(notice.textContent).toContain('已保留当前所选《三年级上册》')
    expect(notice.textContent).toContain('四年级提高班常用《四年级上册》')

    // Clicking the explicit switch button changes cleanly to 四年级上册
    fireEvent.click(screen.getByRole('button', { name: '切换到《四年级上册》' }))
    expect(screen.getByRole('button', { name: '四年级上册', pressed: true })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
