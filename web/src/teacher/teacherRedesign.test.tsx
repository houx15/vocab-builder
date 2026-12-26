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
    usePupilOverview: vi.fn(),
    useClassOverview: vi.fn(),
    useCommonBooks: vi.fn(),
    useTask: vi.fn(),
    useGroups: vi.fn(),
    useStudents: vi.fn(),
    useContentIndex: vi.fn(),
    useTaskReport: vi.fn(),
    useMarkingQueue: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { items: [] } })),
    useStudentProgress: vi.fn(),
    useRecordingPacks: vi.fn(),
    useRecordings: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { items: [] } })),
    createTask: vi.fn(),
    changeTask: vi.fn(),
    changeBookAccess: vi.fn(),
    personalDictation: vi.fn(),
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
    const d = new Date('2026-12-26T04:00:00Z')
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

describe('OverviewPage round-2 desk behavior', () => {
  it('renders 进行中 and 刚到期 sections from GET /tasks?view=desk with 还有 N 人 overflow and 还没有成绩', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const farDue = `${addDays(today, 6)}T00:00:00+08:00`
    const pastDue = `${addDays(today, -2)}T00:00:00+08:00`

    vi.mocked(data.useTasks).mockReturnValue(
      ok({
        rankThreshold: 3,
        timezone: 'Asia/Shanghai',
        pendingMark: 0,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        tasks: [
          {
            id: 't-active',
            period: 'active',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: `${today}T08:00:00+08:00`,
            dueAt: farDue,
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'u1', modules: ['read', 'learn'] }],
            total: 10,
            done: 2,
            onTime: 2,
            inProgress: 0,
            notStarted: 8,
            accuracy: null,
            pendingMark: 0,
            attention: [],
            pupils: Array.from({ length: 10 }, (_, i) => ({
              studentId: `s${i}`,
              name: `学生${i + 1}`,
              done: i < 2 ? 2 : 0,
              total: 2,
              ...(i < 2 ? { completedAt: `${today}T09:00:00+08:00` } : {}),
            })),
          },
          {
            id: 't-recent',
            period: 'recent',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: `${addDays(today, -9)}T08:00:00+08:00`,
            dueAt: pastDue,
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'u2', modules: ['read'] }],
            total: 10,
            done: 10,
            onTime: 10,
            inProgress: 0,
            notStarted: 0,
            accuracy: 92,
            pendingMark: 0,
            attention: [],
          },
        ],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          { id: 's0', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' },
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

    expect(data.useTasks).toHaveBeenCalledWith({ view: 'desk' })
    expect(screen.getByText('进行中')).toBeTruthy()
    expect(screen.getByText('刚到期')).toBeTruthy()
    expect(screen.getByText('2/10 已打卡')).toBeTruthy()
    expect(screen.getByText('还没有成绩')).toBeTruthy()
    expect(screen.getByText('还有 2 人 →')).toBeTruthy()
    expect(screen.queryByText(/等 8 人/)).toBeNull()
    expect(screen.getByRole('link', { name: /历史任务/ })).toBeTruthy()
  })

  it('shows onboarding CTA for a new teacher with zero students', () => {
    vi.mocked(data.useTasks).mockReturnValue(
      ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [], tasks: [] }),
    )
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

  it('shows stale-data alert banner inside marking queue drawer when refresh fails (Cause A)', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    vi.mocked(data.useTasks).mockReturnValue(
      ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 1, checkedIn: [], inactive: [], weakWords: [], tasks: [] }),
    )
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

    fireEvent.click(screen.getByRole('button', { name: /待复核/ }))
    expect(screen.getByRole('alert').textContent).toContain('刷新失败（服务暂时不可用），以下为上次数据')
    expect(screen.getByText('林小禾')).toBeTruthy()
  })
})

describe('TaskReportPage safety & round-2 check-in report', () => {
  const makeTask = (nickname: string) => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 95, responseMs: 120_000, leaves: 10 }
    return {
      id: 't1',
      groupId: 'g1',
      groupName: '三(1)班',
      assignedAt: `${today}T08:00:00+08:00`,
      dueAt: `${addDays(today, 5)}T00:00:00+08:00`,
      cancelledAt: null,
      rankEnabled: true,
      rankThreshold: 3,
      pace: 'normal' as const,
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
          nickname,
          assignedAt: `${today}T08:00:00+08:00`,
          note: '',
          stats: emptyStats,
          summary: {
            newWords: [{ text: 'apple', meaning: '苹果' }],
            reviewed: 5,
            readUnits: 1,
            dictationTotal: 10,
            dictationCorrect: 9,
            dictationAccuracy: 90,
            seconds: 1080,
          },
          items: [{ unitId: 'u1', module: 'read' as const, done: 1, total: 1, completedAt: `${today}T09:00:00+08:00`, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
        },
      ],
    }
  }

  it('never falls back to another pupil when ?student= is missing or deleted', () => {
    vi.mocked(data.useTaskReport).mockReturnValue(ok(makeTask('陈雨桐')))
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

    expect(screen.getByText('找不到该学生的报告')).toBeTruthy()
    expect(screen.queryByText('陈雨桐')).toBeNull()
  })

  it('masks nickname automatically when it equals studentNumber and withholds export when roster fails', () => {
    vi.mocked(data.useTaskReport).mockReturnValue(ok(makeTask('20260101')))
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' }],
      }),
    )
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

    expect((screen.getByRole('button', { name: /下载图片/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText(/20260101/)).toBeNull()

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
    expect((screen.getByRole('button', { name: /下载图片/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/20260101/)).toBeNull()
    expect(screen.getByText('小芽同学')).toBeTruthy()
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
    vi.mocked(data.createTask).mockReset()
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 1, createdAt: '' }] }))
    vi.mocked(data.useStudents).mockReturnValue(
      ok({
        items: [
          {
            id: 's1',
            studentNumber: '101',
            displayName: '林小禾',
            textbookId: 'tb1',
            groupIds: ['g1'],
            books: [
              { bookId: 'b1', grantedAt: '', source: 'teacher' },
              { bookId: 'b2', grantedAt: '', source: 'teacher' },
            ],
            currentBookId: 'b1',
            lastActiveAt: null,
            createdAt: '',
          },
        ],
      }),
    )
    vi.mocked(data.useCommonBooks).mockReturnValue(ok({ bookIds: ['b1', 'b2'], missing: [] }))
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
    vi.mocked(data.personalDictation).mockResolvedValue({ items: [], previewToken: 'tok-1' })
  }

  it('Finding 6: ?unit= from 教材 submits only that exact unit', async () => {
    setupAssignMocks()
    const createMock = vi.mocked(data.createTask).mockResolvedValue({ id: 'task-ok' } as never)

    render(
      <MemoryRouter initialEntries={['/teacher/assign?unit=u-b2-1']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>task-done</div>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText(/满 7 人/)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: '发布给 1 人' })[0])
    await screen.findByText('task-done')
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0][0].units.map((u) => u.unitId)).toEqual(['u-b2-1'])
  })

  it('Cause C: keeps same requestId across lost answer, mode switch, and request_changed; only 另发一份新任务 creates a new id', async () => {
    setupAssignMocks()
    const createMock = vi.mocked(data.createTask)
    createMock.mockRejectedValueOnce(new Error('网络超时'))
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
    createMock.mockResolvedValueOnce({ id: 'existing-task-1' } as never)

    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>opened-existing</div>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getAllByRole('button', { name: '发布给 1 人' })[0])
    await screen.findByText(/网络超时/)
    const firstKey = createMock.mock.calls[0][0].requestId

    // Switch to 个性化布置 and back to 单元任务 — requestId must NOT reset
    fireEvent.click(screen.getByRole('tab', { name: '个性化布置' }))
    fireEvent.click(screen.getByRole('tab', { name: '单元任务' }))

    const dueInput = document.getElementById('unit-due') as HTMLInputElement
    const originalDue = dueInput.value
    fireEvent.change(dueInput, { target: { value: addDays(originalDue, 2) } })
    fireEvent.click(screen.getAllByRole('button', { name: '发布给 1 人' })[0])
    await screen.findByRole('link', { name: '打开已发布任务' })
    expect(screen.getByRole('button', { name: '另发一份新任务' })).toBeTruthy()
    expect(createMock.mock.calls[1][0].requestId).toBe(firstKey)

    fireEvent.change(dueInput, { target: { value: originalDue } })
    fireEvent.click(screen.getAllByRole('button', { name: '发布给 1 人' })[0])
    await screen.findByText('opened-existing')
    expect(createMock.mock.calls[2][0].requestId).toBe(firstKey)
  })

  it('Gate 3: handles 409 duplicate_task with 打开已发布任务 and 另发一份新任务 (allowDuplicate: true kept on retry)', async () => {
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

    render(
      <MemoryRouter initialEntries={['/teacher/assign']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>dup-second-ok</div>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getAllByRole('button', { name: '发布给 1 人' })[0])
    const openLink = await screen.findByRole('link', { name: '打开已发布任务' })
    expect(openLink.getAttribute('href')).toBe('/teacher/tasks/dup-existing-1')

    createMock.mockReset()
    createMock.mockRejectedValueOnce(new Error('网络超时'))
    createMock.mockResolvedValueOnce({ id: 'explicit-dup-2' } as never)
    fireEvent.click(screen.getByRole('button', { name: '另发一份新任务' }))
    await screen.findByText(/网络超时/)
    const dupKey = createMock.mock.calls[0][0].requestId
    expect(createMock.mock.calls[0][0].allowDuplicate).toBe(true)

    fireEvent.click(screen.getAllByRole('button', { name: '发布给 1 人' })[0])
    await screen.findByText('dup-second-ok')
    expect(createMock.mock.calls[1][0].requestId).toBe(dupKey)
    expect(createMock.mock.calls[1][0].allowDuplicate).toBe(true)
  })
})

describe('Gates 2 & 6: BooksPanel modal & single recordings fetch on StudentDetailPage', () => {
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

  it('Gate 6: StudentDetailPage makes ONE recordings query when expanded (zero before expand)', () => {
    const recSpy = vi.mocked(data.useRecordings)
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb1', name: '示例' }, units: [] }))
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useRecordingPacks).mockReturnValue(
      ok([
        { unit: { id: 'u1', title: 'Unit 1', order: 1, sticker: '' }, words: [], texts: [] },
        { unit: { id: 'u2', title: 'Unit 2', order: 2, sticker: '' }, words: [], texts: [] },
      ] as never),
    )
    vi.mocked(data.usePupilOverview).mockReturnValue(
      ok({
        calendar: [],
        daysLearned: 5,
        words: { total: 20, mastered: 12, consolidating: 5, tricky: 3 },
        time: [{ day: '2026-12-26', part: 'learn', seconds: 900 }],
        tasks: [],
      }),
    )
    vi.mocked(data.useStudentProgress).mockReturnValue(
      ok({
        student: { id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: [], books: [], currentBookId: 'b1', lastActiveAt: null, createdAt: '' },
        totalTimeSpentMs: 900_000,
        books: [],
        bookTests: [],
        assignments: [],
        reviewHistory: [],
        wordStates: [],
        recentAttempts: [],
        units: [
          { unitId: 'u1', unitTitle: 'Unit 1', status: 'not_started', timeSpentMs: 0, wordCounts: { total: 5, notStarted: 5, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
          { unitId: 'u2', unitTitle: 'Unit 2', status: 'not_started', timeSpentMs: 0, wordCounts: { total: 5, notStarted: 5, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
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

    // Before expanding, no recordings fetch fired
    expect(recSpy).toHaveBeenLastCalledWith(undefined)
    fireEvent.click(screen.getByRole('button', { name: /查看教材授权与跟读录音/ }))
    // Expanded: ONE single query with 's1' for all units
    expect(recSpy).toHaveBeenLastCalledWith('s1')
  })
})

describe('TaskDetailPage per-part counts and quiet cells', () => {
  it('shows deadline state, 已打卡 x/y, per-part counts, quiet ticks/dashes, and 分享报告 only for started pupils', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [], accuracy: 88, responseMs: 60_000, leaves: 4 }
    const unstartedStats = { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }
    vi.mocked(data.useTask).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三年级演示班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: `${addDays(today, 3)}T00:00:00+08:00`,
        cancelledAt: null,
        rankEnabled: true,
        rankThreshold: 3,
        pace: 'normal',
        shuffle: false,
        note: '',
        total: 2,
        done: 1,
        behind: ['s2'],
        pendingMark: [],
        mistakes: [],
        stats: emptyStats,
        recipients: [
          {
            studentId: 's1',
            nickname: '林小禾',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            items: [{ unitId: 'u1', module: 'learn', done: 14, total: 14, completedAt: `${today}T09:00:00+08:00`, dictationIds: [], pendingMark: [], marked: false, stats: emptyStats }],
          },
          {
            studentId: 's2',
            nickname: '陈明轩',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: unstartedStats,
            items: [{ unitId: 'u1', module: 'learn', done: 0, total: 14, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: unstartedStats }],
          },
        ],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 3 Sunny Days', order: 1, sticker: '' }, book: { id: 'b1', name: '三年级上册' }, wordCount: 14, pack: '' }],
      }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/tasks/t1']}>
        <Routes>
          <Route path="/teacher/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('已打卡 1 / 2 人')).toBeTruthy()
    expect(screen.getByText('未截止')).toBeTruthy()
    expect(screen.getAllByText('还没有成绩').length).toBeGreaterThan(0)
    // Only started pupil gets 分享报告; unstarted pupil has NO 未学习 text
    expect(screen.getAllByRole('link', { name: '分享报告' }).length).toBeGreaterThan(0)
    expect(screen.queryByText('未学习')).toBeNull()
    expect(screen.queryByText(/家长卡/)).toBeNull()
  })
})
