import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Drawer, FilterChip, Segmented } from '../components/DesignPrimitives'
import { addDays, dateInTz, fmtDue, fmtMinutes, fmtPct, uniqueModules } from './taskFormat'

vi.mock('./data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./data')>()
  return {
    ...actual,
    useTasks: vi.fn(),
    useStudentReport: vi.fn(),
    useTask: vi.fn(),
    useGroups: vi.fn(),
    useStudents: vi.fn(),
    useContentIndex: vi.fn(),
    useTaskReport: vi.fn(),
    useMarkingQueue: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { items: [] } })),
    useStudentProgress: vi.fn(),
    useAllPacks: vi.fn(),
    useRecordings: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { items: [] } })),
    createTask: vi.fn(),
    changeTask: vi.fn(),
    changeBookAccess: vi.fn(),
    useTeacherBase: () => '/teacher',
  }
})

import { ApiFailure } from '../lib/api'
import * as data from './data'
import { AssignPage } from './pages/AssignPage'
import { BooksPanel } from './pages/BooksPanel'
import { OverviewPage } from './pages/OverviewPage'
import { StudentDetailPage } from './pages/StudentDetailPage'
import { TaskDetailPage } from './pages/TaskDetailPage'
import { TaskReportPage } from './pages/TaskReportPage'
import { RevokeClassBookModal } from './RevokeClassBookModal'

function ok<T>(v: T) {
  return { loading: false, error: null, errorStatus: null, fresh: true, data: v }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('taskFormat helpers', () => {
  it('computes dates in timezone and adds days cleanly', () => {
    const d = new Date('2026-12-26T04:00:00Z') // 12:00 Asia/Shanghai
    expect(dateInTz(d, 'Asia/Shanghai')).toBe('2026-12-26')
    expect(addDays('2026-12-26', 7)).toBe('2027-01-02')
  })

  it('treats dueAt as exclusive midnight upper bound and marks <=1 day left urgent', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const dueTomorrowMidnight = `${addDays(today, 2)}T00:00:00+08:00`
    const res = fmtDue(dueTomorrowMidnight, 'Asia/Shanghai')
    expect(res.urgent).toBe(true)
    expect(res.short).toContain('明天')

    const dueWeekMidnight = `${addDays(today, 8)}T00:00:00+08:00`
    const far = fmtDue(dueWeekMidnight, 'Asia/Shanghai')
    expect(far.urgent).toBe(false)
    expect(far.short).toContain('7 天')
  })

  it('formats percentages, minutes, and unique ordered modules', () => {
    expect(fmtPct(84.6)).toBe('85%')
    expect(fmtPct(1)).toBe('1%')
    expect(fmtPct(0.6)).toBe('1%')
    expect(fmtPct(null)).toBe('—')
    expect(fmtMinutes(null)).toBe('—')
    expect(fmtMinutes(30_000)).toBe('<1 分')
    expect(fmtMinutes(420_000)).toBe('7 分')
    expect(
      uniqueModules([
        { unitId: 'u1', modules: ['dictate', 'read'] },
        { unitId: 'u2', modules: ['learn', 'read'] },
      ]),
    ).toEqual(['read', 'learn', 'dictate'])
  })
})

describe('DesignPrimitives accessibility', () => {
  it('supports Segmented radiogroup, FilterChip pressed state, and Drawer Escape key', () => {
    const onSeg = vi.fn()
    const onClose = vi.fn()
    render(
      <>
        <Segmented
          label="切换"
          value="a"
          onChange={onSeg}
          options={[
            { value: 'a', label: '进行中' },
            { value: 'b', label: '全部' },
          ]}
        />
        <FilterChip active onClick={() => {}} count={12}>
          三(1)班
        </FilterChip>
        <Drawer open onClose={onClose} title="今日签到">
          <p>内容</p>
        </Drawer>
      </>,
    )
    expect(screen.getByRole('tablist', { name: '切换' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: '全部' }))
    expect(onSeg).toHaveBeenCalledWith('b')
    expect(screen.getByRole('button', { name: /三\(1\)班/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('OverviewPage behavior', () => {
  it('shows calm state when no task is urgent, orders earliest due first, and labels 好几天没学', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const farDue1 = `${addDays(today, 6)}T00:00:00+08:00`
    const farDue2 = `${addDays(today, 3)}T00:00:00+08:00`

    vi.mocked(data.useTasks).mockReturnValue(
      ok({
        rankThreshold: 3, timezone: 'Asia/Shanghai',
        pendingMark: 2,
        checkedIn: ['s1'],
        inactive: [{ studentId: 's2', missedDays: 4, neverStarted: false }],
        weakWords: [{ unitId: 'u1', wordId: 'w1', word: 'sheep', meaning: '绵羊', errors: 3, attempts: 6 }],
        tasks: [
          {
            id: 't-later',
            groupId: 'g1',
            groupName: '三(2)班',
            assignedAt: `${today}T08:00:00+08:00`,
            dueAt: farDue1,
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'u2', modules: ['read'] }],
            total: 16,
            done: 0,
            onTime: 0,
            inProgress: 2,
            notStarted: 14,
            accuracy: null,
            pendingMark: 0,
            attention: [{ studentId: 's2', nickname: '周小禾', notStarted: true, errors: 0, wrongWordCount: 0, pendingMark: 0 }],
          },
          {
            id: 't-sooner',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: `${today}T08:00:00+08:00`,
            dueAt: farDue2,
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'u1', modules: ['read', 'learn', 'dictate'] }],
            total: 16,
            done: 4,
            onTime: 4,
            inProgress: 6,
            notStarted: 6,
            accuracy: 90,
            pendingMark: 2,
            attention: [],
          },
        ],
      }),
    )
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 2, createdAt: '' }] }))
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          { id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '', leaves: 12 },
          { id: 's2', studentNumber: '102', displayName: '周小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '', leaves: 4 },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [
          { unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' },
          { unit: { id: 'u2', title: 'Unit 2 Garden', order: 2, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' },
        ],
      }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/data']}>
        <OverviewPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('没有快到期的')).toBeTruthy()
    expect(screen.getByText('好几天没学')).toBeTruthy()
    expect(screen.getByText(/4 天未学/)).toBeTruthy()
    expect(screen.getByText('4/16 完成')).toBeTruthy()
    const links = screen.getAllByRole('link').map((l) => l.textContent)
    expect(links.indexOf('Unit 1 Farm')).toBeLessThan(links.indexOf('Unit 2 Garden'))
    expect(screen.queryByText('周小禾 · 未开始')).toBeNull()
  })

  it('shows onboarding CTA for a new teacher with zero students', () => {
    vi.mocked(data.useTasks).mockReturnValue(
      ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [], tasks: [] }),
    )
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useContentIndex).mockReturnValue({ loading: false, error: null, errorStatus: null, fresh: true, data: null })

    render(
      <MemoryRouter initialEntries={['/teacher/data']}>
        <OverviewPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('先添加你的第一批学生')).toBeTruthy()
    expect(screen.getByRole('button', { name: '添加学生' })).toBeTruthy()
  })

  it('shows historical on-time / unfinished summary instead of 进展顺利 in past period', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const pastDue = `${addDays(today, -3)}T00:00:00+08:00`
    vi.mocked(data.useTasks).mockReturnValue(
      ok({
        rankThreshold: 3, timezone: 'Asia/Shanghai',
        pendingMark: 0,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        tasks: [
          {
            id: 't-past',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: `${addDays(today, -10)}T08:00:00+08:00`,
            dueAt: pastDue,
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'u1', modules: ['read'] }],
            total: 10,
            done: 8,
            onTime: 7,
            inProgress: 1,
            notStarted: 1,
            accuracy: 92,
            pendingMark: 0,
            attention: [],
          },
        ],
      }),
    )
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 10, createdAt: '' }] }))
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          { id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '', leaves: 12 },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/data']}>
        <OverviewPage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('tab', { name: '近 30 天' }))
    expect(screen.getByText('按时完成人次')).toBeTruthy()
    expect(screen.getByText('7/10')).toBeTruthy()
    expect(screen.getByText('2 人次')).toBeTruthy()
    expect(screen.getByText('未完成')).toBeTruthy()
    expect(screen.queryByText('进展顺利')).toBeNull()
  })
})

describe('TaskReportPage parent card default & safety', () => {
  it('shows child real name by default and anonymizes when 隐藏姓名 is checked', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 95, responseMs: 120_000, leaves: 10 }
    vi.mocked(data.useTaskReport).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: `${addDays(today, 5)}T00:00:00+08:00`,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 1,
        done: 1,
        behind: [],
        pendingMark: [],
        mistakes: [],
        stats: emptyStats,
        recipients: [
          {
            studentId: 's1',
            nickname: '陈雨桐',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            items: [{ unitId: 'u1', module: 'read', done: 1, total: 1, completedAt: `${today}T09:00:00+08:00`, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
          },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          { id: 's1', studentNumber: '101', displayName: '陈雨桐', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' },
        ],
      }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/reports/t1']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('陈雨桐的学习单')).toBeTruthy()
    const cb = screen.getByLabelText('隐藏姓名') as HTMLInputElement
    expect(cb.checked).toBe(false)
    fireEvent.click(cb)
    expect(screen.getByText('小芽同学的学习单')).toBeTruthy()
  })

  it('never falls back to another pupil when ?student= is missing or deleted', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 95, responseMs: 120_000, leaves: 10 }
    vi.mocked(data.useTaskReport).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: `${addDays(today, 5)}T00:00:00+08:00`,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 1,
        done: 1,
        behind: [],
        pendingMark: [],
        mistakes: [],
        stats: emptyStats,
        recipients: [
          {
            studentId: 's1',
            nickname: '陈雨桐',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            items: [{ unitId: 'u1', module: 'read', done: 1, total: 1, completedAt: `${today}T09:00:00+08:00`, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
          },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: [] }))

    render(
      <MemoryRouter initialEntries={['/teacher/reports/t1?student=deleted-id']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('找不到该学生的学习单')).toBeTruthy()
    expect(screen.queryByText('陈雨桐的学习单')).toBeNull()
  })

  it('hides nickname automatically when it equals studentNumber', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 95, responseMs: 120_000, leaves: 10 }
    vi.mocked(data.useTaskReport).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: `${addDays(today, 5)}T00:00:00+08:00`,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 1,
        done: 1,
        behind: [],
        pendingMark: [],
        mistakes: [],
        stats: emptyStats,
        recipients: [
          {
            studentId: 's1',
            nickname: '20260101',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            items: [{ unitId: 'u1', module: 'read', done: 1, total: 1, completedAt: `${today}T09:00:00+08:00`, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
          },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          { id: 's1', studentNumber: '20260101', displayName: '20260101', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' },
        ],
      }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/reports/t1']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('小芽同学的学习单')).toBeTruthy()
    expect(screen.queryByText('20260101的学习单')).toBeNull()
  })

  it('withholds names and disables export when roster arrives late or fails, and masks number-nicknames in class brief follow-up list', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 95, responseMs: 120_000, leaves: 10 }
    vi.mocked(data.useTaskReport).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: `${addDays(today, 5)}T00:00:00+08:00`,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 1,
        done: 0,
        behind: ['s1'],
        pendingMark: [],
        mistakes: [],
        stats: emptyStats,
        recipients: [
          {
            studentId: 's1',
            nickname: '20260101',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            items: [{ unitId: 'u1', module: 'read', done: 0, total: 1, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
          },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )
    // Roster failed to load
    vi.mocked(data.useStudents).mockReturnValue({
      loading: false,
      error: '网络断开',
      errorStatus: 0,
      fresh: false,
      data: null,
    })

    const view = render(
      <MemoryRouter initialEntries={['/teacher/reports/t1']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Export and print disabled, unverified studentNumber NEVER painted
    expect((screen.getByRole('button', { name: /保存家长长图/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /打印班级简报/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText(/20260101/)).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('学生名册刷新失败')

    // Now fresh roster arrives: buttons enable, and studentNumber nickname is masked in BOTH parent card and class brief follow-up list
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          { id: 's1', studentNumber: '20260101', displayName: '20260101', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' },
        ],
      }),
    )
    view.rerender(
      <MemoryRouter initialEntries={['/teacher/reports/t1']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect((screen.getByRole('button', { name: /保存家长长图/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/20260101/)).toBeNull()
    expect(screen.getByText('小芽同学的学习单')).toBeTruthy()
    expect(screen.getByText('小芽同学')).toBeTruthy()
  })
})

describe('OverviewPage marking queue stale error (Cause A)', () => {
  it('shows stale-data alert banner inside marking queue drawer when refresh fails', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    vi.mocked(data.useTasks).mockReturnValue(
      ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 1, checkedIn: [], inactive: [], weakWords: [], tasks: [] }),
    )
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 1, createdAt: '' }] }))
    vi.mocked(data.useStudents).mockReturnValue(
      ok({ items: [{ id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' }] }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb1', name: '示例' }, units: [] }))
    vi.mocked(data.useMarkingQueue).mockReturnValue({
      loading: false,
      error: '服务暂时不可用',
      errorStatus: 503,
      fresh: false,
      data: {
        items: [
          { id: 'd1', studentId: 's1', displayName: '林小禾', title: 'Unit 1 听写', submittedAt: `${today}T08:00:00+08:00`, publishedAt: null, redoOf: null, taskIds: [] },
        ],
      },
    })

    render(
      <MemoryRouter initialEntries={['/teacher/data']}>
        <OverviewPage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /听写待复核/ }))
    expect(screen.getByRole('alert').textContent).toContain('刷新失败（服务暂时不可用），以下为上次数据')
    expect(screen.getByText('林小禾')).toBeTruthy()
  })
})

describe('RevokeClassBookModal unified studentIds flow (Cause B)', () => {
  it('previews studentIds bulk removal preserving other class grants by default', async () => {
    vi.mocked(data.changeBookAccess).mockResolvedValue({
      students: [],
      effects: [
        { studentId: 's1', displayName: '林小禾', bookId: 'b2', direct: false, otherGroupIds: ['gB'], losesAccess: false, blocked: '' },
        { studentId: 's2', displayName: '周小禾', bookId: 'b2', direct: true, otherGroupIds: [], losesAccess: true, blocked: '' },
      ],
    })

    render(
      <RevokeClassBookModal
        studentIds={['s1', 's2']}
        scopeLabel="已选 2 人"
        bookId="b2"
        bookName="三年级下册"
        groupNames={new Map([['gB', '三(2) 晴空班']])}
        onClose={() => {}}
        onDone={() => {}}
      />,
    )

    expect(await screen.findByText(/仍保留《三年级下册》（1 人/)).toBeTruthy()
    expect(screen.getByText('三(2) 晴空班')).toBeTruthy()
    expect(vi.mocked(data.changeBookAccess)).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'revoke', studentIds: ['s1', 's2'], preview: true, includeShared: false }),
    )
  })
})

describe('AssignPage idempotency & Finding 6 unit set (Cause C + Finding 6)', () => {
  const setupAssignMocks = () => {
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 1, createdAt: '' }] }))
    vi.mocked(data.useStudents).mockReturnValue(
      ok({ items: [{ id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' }] }),
    )
    vi.mocked(data.useTasks).mockReturnValue(
      ok({ rankThreshold: 7, timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [], tasks: [] }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [
          { unit: { id: 'u-b1-1', title: 'Unit 1 BookA', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 10, pack: '' },
          { unit: { id: 'u-b2-1', title: 'Unit 1 BookB', order: 1, sticker: '' }, book: { id: 'b2', name: '三下' }, wordCount: 12, pack: '' },
        ],
      }),
    )
  }

  it('Finding 6: ?unit= from 教材 overrides remembered book preference and submits only that exact unit', async () => {
    localStorage.setItem('yaya_assign_prefs_v1', JSON.stringify({ bookId: 'b2', groupId: 'g1' }))
    setupAssignMocks()
    const createMock = vi.mocked(data.createTask).mockResolvedValue({ id: 'task-ok' } as never)

    render(
      <MemoryRouter initialEntries={['/teacher/assign?unit=u-b1-1']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>task-done</div>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText(/满 7 人/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    await screen.findByText('task-done')
    expect(createMock).toHaveBeenCalledTimes(1)
    const payload = createMock.mock.calls[0][0]
    expect(payload.units.map((u) => u.unitId)).toEqual(['u-b1-1'])
    localStorage.clear()
  })

  it('Cause C: keeps same requestId across lost answer, mode switch, and request_changed; only 另发一份新任务 creates a new id', async () => {
    setupAssignMocks()
    const createMock = vi.mocked(data.createTask)
    // 1. First publish: network answer lost
    createMock.mockRejectedValueOnce(new Error('网络超时'))
    // 2. Date changed, publish again -> 409 request_changed with existingTask
    const conflictErr = new ApiFailure(409, {
      code: 'request_changed',
      message: '这份任务已经发布过，修改后的内容与已发布的任务不同。',
      existingTask: {
        id: 'existing-task-1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: '',
        dueAt: null,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 1,
        done: 0,
        behind: [],
        pendingMark: [],
        mistakes: [],
        stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
        recipients: [],
      },
    })
    createMock.mockRejectedValueOnce(conflictErr)
    // 3. Change date back and publish -> replays same requestId -> 200 existing-task-1
    createMock.mockResolvedValueOnce({ id: 'existing-task-1' } as never)

    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>opened-existing</div>} />
        </Routes>
      </MemoryRouter>,
    )

    // Publish 1 (lost answer)
    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    await screen.findByText(/网络超时/)
    const firstKey = createMock.mock.calls[0][0].requestId

    // Switch to 按词听写 and back to 单元任务 — requestId must NOT reset!
    fireEvent.click(screen.getByRole('tab', { name: '按词听写' }))
    fireEvent.click(screen.getByRole('tab', { name: '单元任务' }))

    // Change due date to 3 天后 and publish -> gets 409 request_changed with two explicit choices
    fireEvent.click(screen.getByRole('button', { name: /3 天后/ }))
    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    await screen.findByRole('link', { name: '打开已发布任务' })
    expect(screen.getByRole('button', { name: '另发一份新任务' })).toBeTruthy()
    expect(createMock.mock.calls[1][0].requestId).toBe(firstKey)

    // Change due date back to 一周后 and click publish -> STILL sends firstKey (no duplicate!)
    fireEvent.click(screen.getByRole('button', { name: /一周后/ }))
    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    await screen.findByText('opened-existing')
    expect(createMock.mock.calls[2][0].requestId).toBe(firstKey)
  })

  it('Cause C: clicking 另发一份新任务 on request_changed creates a brand-new requestId', async () => {
    setupAssignMocks()
    const createMock = vi.mocked(data.createTask)
    createMock.mockRejectedValueOnce(
      new ApiFailure(409, {
        code: 'request_changed',
        message: '这份任务已经发布过，修改后的内容与已发布的任务不同。',
        existingTask: {
          id: 'existing-task-1',
          groupId: 'g1',
          groupName: '三(1)班',
          assignedAt: '',
          dueAt: null,
          cancelledAt: null,
          rankEnabled: true,
          rankThreshold: 3,
          pace: 'normal',
          shuffle: false,
          note: '',
          total: 1,
          done: 0,
          behind: [],
          pendingMark: [],
          mistakes: [],
          stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
          recipients: [],
        },
      }),
    )
    createMock.mockResolvedValueOnce({ id: 'second-task-2' } as never)

    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>opened-second</div>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    const secondBtn = await screen.findByRole('button', { name: '另发一份新任务' })
    const firstKey = createMock.mock.calls[0][0].requestId
    fireEvent.click(secondBtn)
    await screen.findByText('opened-second')
    expect(createMock.mock.calls[1][0].requestId).not.toBe(firstKey)
    expect(createMock.mock.calls[1][0].allowDuplicate).toBe(true)
  })

  it('Gate 3: handles 409 duplicate_task (after page reload) with 打开已发布任务 and 另发一份新任务 (allowDuplicate: true)', async () => {
    setupAssignMocks()
    const createMock = vi.mocked(data.createTask)
    createMock.mockRejectedValueOnce(
      new ApiFailure(409, {
        code: 'duplicate_task',
        message: '近 24 小时内已经发过一份完全相同的进行中任务。',
        existingTask: {
          id: 'dup-existing-1',
          groupId: 'g1',
          groupName: '三(1)班',
          assignedAt: '',
          dueAt: null,
          cancelledAt: null,
          rankEnabled: true,
          rankThreshold: 3,
          pace: 'normal',
          shuffle: false,
          note: '',
          total: 1,
          done: 0,
          behind: [],
          pendingMark: [],
          mistakes: [],
          stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
          recipients: [],
        },
      }),
    )
    createMock.mockResolvedValueOnce({ id: 'explicit-dup-2' } as never)

    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>dup-second-ok</div>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    const openLink = await screen.findByRole('link', { name: '打开已发布任务' })
    expect(openLink.getAttribute('href')).toBe('/teacher/tasks/dup-existing-1')
    // Simulate lost response on 另发一份新任务, followed by a plain retry: retry MUST keep both freshId and allowDuplicate: true!
    createMock.mockReset()
    createMock.mockRejectedValueOnce(new Error('网络超时'))
    createMock.mockResolvedValueOnce({ id: 'explicit-dup-2' } as never)
    fireEvent.click(screen.getByRole('button', { name: '另发一份新任务' }))
    await screen.findByText(/网络超时/)
    const dupKey = createMock.mock.calls[0][0].requestId
    expect(createMock.mock.calls[0][0].allowDuplicate).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /发布给三\(1\)班/ }))
    await screen.findByText('dup-second-ok')
    expect(createMock.mock.calls[1][0].requestId).toBe(dupKey)
    expect(createMock.mock.calls[1][0].allowDuplicate).toBe(true)
  })
})

describe('Gates 2, 5, 6: BooksPanel modal, TaskReport note draft preservation, single recordings fetch', () => {
  it('Gate 2: BooksPanel 取消开通 opens unified source-aware RevokeClassBookModal via POST /book-access', async () => {
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb1', name: '示例' }, units: [] }))
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'gB', name: '乙班', memberCount: 1, createdAt: '' }] }))
    vi.mocked(data.changeBookAccess).mockResolvedValue({
      students: [],
      effects: [{ studentId: 's1', displayName: '林小禾', bookId: 'b2', direct: false, otherGroupIds: ['gB'], losesAccess: false, blocked: '' }],
    })

    render(
      <MemoryRouter>
        <BooksPanel
          student={{ id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['gB'], books: [], currentBookId: 'b1', lastActiveAt: null, createdAt: '' }}
          currentBookId="b1"
          tests={[]}
          books={[
            { bookId: 'b1', bookName: '第一册', grantedAt: '2026-12-01T00:00:00Z', source: 'teacher', undoable: false, wordCounts: { total: 10, notStarted: 10, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
            { bookId: 'b2', bookName: '第二册', grantedAt: '2026-12-02T00:00:00Z', source: 'teacher', undoable: true, wordCounts: { total: 10, notStarted: 10, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
          ]}
        />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: '取消开通' }))
    expect(await screen.findByText(/仍保留《第二册》/)).toBeTruthy()
    expect(screen.getByText('乙班')).toBeTruthy()
    expect(vi.mocked(data.changeBookAccess)).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'revoke', studentIds: ['s1'], bookIds: ['b2'], preview: true, includeShared: false }),
    )
  })

  it('Gate 5: keeps further typing while saving a teacher note on TaskReportPage', async () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 95, responseMs: 120_000, leaves: 10 }
    vi.mocked(data.useTaskReport).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: `${addDays(today, 5)}T00:00:00+08:00`,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 1,
        done: 1,
        behind: [],
        pendingMark: [],
        mistakes: [],
        stats: emptyStats,
        recipients: [
          {
            studentId: 's1',
            nickname: '陈雨桐',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            items: [{ unitId: 'u1', module: 'read', done: 1, total: 1, completedAt: `${today}T09:00:00+08:00`, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
          },
        ],
      }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(
      ok({ items: [{ id: 's1', studentNumber: '101', displayName: '陈雨桐', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' }] }),
    )

    let resolveSave!: (v: unknown) => void
    vi.mocked(data.changeTask).mockReturnValue(new Promise((res) => { resolveSave = res }) as never)

    render(
      <MemoryRouter initialEntries={['/teacher/reports/t1']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const textarea = screen.getByPlaceholderText('写一句给家长的话（可选）') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '很棒' } })
    fireEvent.click(screen.getByRole('button', { name: '保存寄语' }))

    // While save is in flight, teacher keeps typing!
    fireEvent.change(textarea, { target: { value: '很棒，明天继续加油' } })
    resolveSave({ id: 't1' })
    await screen.findByText('寄语已保存')
    expect(textarea.value).toBe('很棒，明天继续加油')
  })

  it('Gate 6: StudentDetailPage makes ONE recordings query for all units instead of one per unit', () => {
    const recSpy = vi.mocked(data.useRecordings)
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb1', name: '示例' }, units: [] }))
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useAllPacks).mockReturnValue(
      ok([
        { unit: { id: 'u1', title: 'Unit 1', order: 1, sticker: '' }, words: [], texts: [] },
        { unit: { id: 'u2', title: 'Unit 2', order: 2, sticker: '' }, words: [], texts: [] },
        { unit: { id: 'u3', title: 'Unit 3', order: 3, sticker: '' }, words: [], texts: [] },
      ] as never),
    )
    vi.mocked(data.useStudentReport).mockReturnValue(ok({ tasks: [
      { id: 'class-task', groupName: '体验班', recipients: [{ studentId: 's1', assignedAt: '2026-12-20T12:00:00Z',
        items: [{ unitId: 'u1', module: 'learn' }, { unitId: 'u1', module: 'read' }, { unitId: 'u2', module: 'dictate' }] }] },
      { id: 'cancelled', cancelledAt: '2026-12-21T12:00:00Z', recipients: [] },
    ] } as never))
    vi.mocked(data.useStudentProgress).mockReturnValue(
      ok({
        student: { id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: [], books: [], currentBookId: 'b1', lastActiveAt: null, createdAt: '' },
        totalTimeSpentMs: 0,
        books: [],
        bookTests: [],
        assignments: [],
        reviewHistory: [],
        wordStates: [],
        recentAttempts: [],
        units: [
          { unitId: 'u1', unitTitle: 'Unit 1', status: 'not_started', timeSpentMs: 0, wordCounts: { total: 5, notStarted: 5, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
          { unitId: 'u2', unitTitle: 'Unit 2', status: 'not_started', timeSpentMs: 0, wordCounts: { total: 5, notStarted: 5, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
          { unitId: 'u3', unitTitle: 'Unit 3', status: 'not_started', timeSpentMs: 0, wordCounts: { total: 5, notStarted: 5, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
        ],
      } as never),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/students/s1']}>
        <Routes>
          <Route path="/teacher/students/:studentId" element={<StudentDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.queryByText('还没有给这个学生布置单元。')).toBeNull()
    const assigned = document.querySelectorAll('a[href^="/teacher/tasks/class-task"]')
    expect(assigned).toHaveLength(2)
    expect(assigned[0].textContent).toContain('体验班')
    expect(assigned[0].textContent).toContain('单词学习')
    expect(assigned[1].textContent).toContain('单词听写')
    expect(recSpy).toHaveBeenCalledTimes(1)
    expect(recSpy).toHaveBeenCalledWith('s1')
  })
})

it('keeps class headcount, error events, word count and response time distinct on every teacher view', () => {
  const pupils = ['甲', '乙', '丙'].map((displayName, i) => ({
    id: 'p' + i, displayName, studentNumber: 'demo' + i, groupIds: ['g1'], books: [],
  }))
  const unitId = 'u1'
  const mistakes = Array.from({ length: 5 }, (_, i) => ({
    unitId, wordId: 'w' + i, word: 'word' + i, meaning: '', studentIds: i ? ['p0'] : ['p0', 'p1'],
    errors: [3, 2, 1, 1, 1][i], attempts: 6, spellings: [],
  }))
  const stats = { words: mistakes, wrongWords: mistakes, accuracy: 100 * 22 / 30, responseMs: 180000, leaves: 0 }
  const task = {
    id: 'task', groupId: 'g1', groupName: '体验班', rankEnabled: true, rankThreshold: 3, assignedAt: new Date().toISOString(),
    dueAt: null, done: 3, total: 3, behind: [], pendingMark: [], mistakes, stats, note: '',
    recipients: pupils.map(p => ({ studentId: p.id, nickname: p.displayName, note: '',
      items: [{ unitId, module: 'learn', done: 5, total: 5, completedAt: new Date().toISOString(), pendingMark: [] }],
      stats: { ...stats, responseMs: 60000, wrongWords: mistakes.filter(m => m.studentIds.includes(p.id)) } })),
  }
  vi.mocked(data.useTask).mockReturnValue(ok(task as never))
  vi.mocked(data.useTaskReport).mockReturnValue(ok(task as never))
  vi.mocked(data.useStudents).mockReturnValue(ok({ items: pupils } as never))
  vi.mocked(data.useGroups).mockReturnValue(ok({ items: [] }))
  vi.mocked(data.useContentIndex).mockReturnValue(ok({ units: [] } as never))
  vi.mocked(data.useTasks).mockReturnValue(ok({ timezone: 'Asia/Shanghai', rankThreshold: 3, checkedIn: [], inactive: [],
    pendingMark: 0, weakWords: [...mistakes, ...[5, 6].map(i => ({ ...mistakes[1], wordId: 'w' + i, word: 'word' + i }))], tasks: [{ ...task, units: [{ unitId, modules: ['learn'] }], inProgress: 0,
      notStarted: 0, pendingMark: 0, onTime: 3, accuracy: stats.accuracy,
      attention: [{ studentId: 'p0', nickname: '甲', errors: 7, wrongWordCount: 5, pendingMark: 0, notStarted: false }] }] } as never))
  for (const Page of [TaskDetailPage, TaskReportPage, OverviewPage]) {
    const view = render(<MemoryRouter><Page /></MemoryRouter>)
    if (Page === OverviewPage) {
      expect(screen.getByText('7 词')).toBeTruthy()
      expect(screen.getByText('word6')).toBeTruthy()
      expect(screen.getByText('甲 · 错 5 词')).toBeTruthy()
      expect(screen.getByText('错 3/6 次')).toBeTruthy()
    } else {
      expect(screen.getByText('2 人错')).toBeTruthy()
      expect(screen.queryByText('3 人错')).toBeNull()
      if (Page === TaskReportPage) expect(screen.getByText('累计作答用时')).toBeTruthy()
      else expect(screen.getByText(/满 3 人/)).toBeTruthy()
    }
    view.unmount()
  }

  const second = { ...task.recipients[0].items[0], unitId: 'u2', total: 15, done: 15, accuracy: 100 }
  const first = { ...task.recipients[0].items[0], accuracy: 20 }
  const multiBook = { ...task, recipients: task.recipients.map(r => ({ ...r, items: [first, second] })) }
  vi.mocked(data.useTask).mockReturnValue(ok(multiBook as never))
  vi.mocked(data.useContentIndex).mockReturnValue(ok({ units: [first, second].map(i => ({
    unit: { id: i.unitId, title: i.unitId }, book: { name: '示例册' + i.unitId }, wordCount: i.total,
  })) } as never))
  vi.mocked(data.useTaskReport).mockReturnValue(ok(multiBook as never))
  const brief = render(<MemoryRouter><TaskReportPage /></MemoryRouter>)
  expect(screen.getByText(/示例册u1、示例册u2/)).toBeTruthy()
  brief.unmount()
  render(<MemoryRouter><TaskDetailPage /></MemoryRouter>)
  expect(screen.getByText('20 词')).toBeTruthy()
  expect(screen.getAllByText('80%').length).toBeGreaterThan(0)
})
