import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreviewReader } from '../preview/PreviewPage'
import { UnitWordList } from '../student/SelfStudyPage'
import { UnitReadView } from '../student/UnitReadPage'
import { ContentPage, TEACHER_TEXTBOOK_COMPONENTS } from './pages/ContentPage'
import { ClassPage } from './pages/ClassPage'
import { StudentDetailPage } from './pages/StudentDetailPage'
import { TaskPupilPage } from './pages/TaskPupilPage'
import { TaskReportPage } from './pages/TaskReportPage'
import { AssignPage } from './pages/AssignPage'
import { StudentsPage } from './pages/StudentsPage'
import { addDays, dateInTz } from './taskFormat'

vi.mock('./data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./data')>()
  return {
    ...actual,
    useTasks: vi.fn(),
    useClassOverview: vi.fn(),
    usePupilOverview: vi.fn(),
    useCommonBooks: vi.fn(),
    useTaskReport: vi.fn(),
    useStudentProgress: vi.fn(),
    useRecordingPacks: vi.fn(),
    useRecordings: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { items: [] } })),
    useGroups: vi.fn(),
    useStudents: vi.fn(),
    useContentIndex: vi.fn(),
    usePack: vi.fn(),
    useBookAccess: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { students: [] } })),
    useLatestBatch: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: null })),
    useBookTests: vi.fn(() => ({ loading: false, error: null, errorStatus: null, fresh: true, data: { items: [] } })),
    personalDictation: vi.fn(),
    createGroup: vi.fn(),
    updateGroupMembers: vi.fn(),
    changeBookAccess: vi.fn(),
    useTeacherBase: () => '/teacher',
  }
})

import * as data from './data'

function ok<T>(v: T) {
  return { loading: false, error: null, errorStatus: null, fresh: true, data: v }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
})

describe('教材 (ContentPage) exact pupil component reuse & zero writes', () => {
  it('Mandatory test 1: teacher 教材 and pupil reading/word-list screens use the exact same component references', () => {
    expect(TEACHER_TEXTBOOK_COMPONENTS.PreviewReader).toBe(PreviewReader)
    expect(TEACHER_TEXTBOOK_COMPONENTS.UnitReadView).toBe(UnitReadView)
    expect(TEACHER_TEXTBOOK_COMPONENTS.UnitWordList).toBe(UnitWordList)
  })

  it('Mandatory test 2: teacher 教材 renders the real pupil UnitReadView & UnitWordList with zero API writes and zero storage writes', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    const pack = {
      schemaVersion: '1.0',
      textbook: { id: 'tb1', name: '演示教材' },
      book: { id: 'b-plain', name: '三年级上册' },
      unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' },
      words: [
        { id: 'w1', text: 'apple', zh: '苹果', pos: 'n.', ipa: '/ˈæpl/', audio: 'a.mp3', phonics: [], morphemes: [], defaultBlankOrder: [], reviewDistractors: { meaningOptions: [], wordOptions: [] } },
      ],
      texts: [
        { id: 't1', title: 'Story', kind: 'dialogue', sentences: [{ id: 's1', text: 'Hello farm!', zh: '你好农场！', audio: 's1.mp3' }] },
      ],
    }

    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '演示教材' },
        units: [{ unit: { id: 'u1', title: 'Unit 1 Farm', order: 1, sticker: '' }, book: { id: 'b-plain', name: '三年级上册' }, wordCount: 1, pack: '' }],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.usePack).mockReturnValue(ok(pack as never))

    const { container } = render(
      <MemoryRouter initialEntries={['/teacher/content']}>
        <ContentPage />
      </MemoryRouter>,
    )

    // Renders the exact shared pupil components in teacher read-only mode
    const readerEl = container.querySelector('[data-component="unit-read-view"]')
    expect(readerEl).toBeTruthy()
    expect(readerEl?.getAttribute('data-mode')).toBe('teacher')
    expect(container.querySelector('[data-component="unit-word-list"]')).toBeTruthy()
    // Marks only 预览 (no finish button, no 目录 button)
    expect(screen.getByText('预览')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /完成本单元点读/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /目录/ })).toBeNull()

    // Click sentence & word audio buttons -> ZERO write requests and ZERO localStorage writes!
    fireEvent.click(screen.getByRole('button', { name: /Hello farm!/ }))
    fireEvent.click(screen.getByRole('button', { name: '朗读 apple' }))

    const writeCalls = fetchSpy.mock.calls.filter(([, init]) => {
      const m = (init?.method ?? 'GET').toUpperCase()
      return m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE'
    })
    expect(writeCalls).toHaveLength(0)
    expect(setItemSpy).not.toHaveBeenCalled()

    fetchSpy.mockRestore()
    setItemSpy.mockRestore()
  })
})

describe('Round-2 picture-notes & decisions invariants', () => {
  it('ClassPage ranking shows ONE number only and pupil cards omit repeated 详情 →', () => {
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三年级一班', memberCount: 2, createdAt: '' }] }))
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1', order: 1, sticker: '' }, book: { id: 'b1', name: '三年级上册' }, wordCount: 10, pack: '' }],
      }),
    )
    vi.mocked(data.useClassOverview).mockReturnValue(
      ok({
        rankingOpen: true,
        members: [
          { studentId: 's1', name: '林小禾', newWords: 46, place: 1 },
          { studentId: 's2', name: '王子涵', newWords: 32, place: 2 },
        ],
        weakWords: [{ unitId: 'u1', wordId: 'w1', word: 'lantern', meaning: '灯笼', errors: 5, attempts: 8, studentIds: ['s1', 's2'], spellings: [] }],
        latest: [],
        common: { bookIds: ['b1'], missing: [] },
      }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/groups/g1']}>
        <Routes>
          <Route path="/teacher/groups/:groupId" element={<ClassPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('46 词')).toBeTruthy()
    expect(screen.queryByText(/本周新掌握/)).toBeNull()
    expect(screen.queryByText(/详情 →/)).toBeNull()
    expect(screen.getByText('整体薄弱词')).toBeTruthy()
    expect(screen.getByText('lantern')).toBeTruthy()
  })

  it('StudentDetailPage uses heading 任务 (not ta 的任务), exact calendar 打卡 count, and never paints done task red', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const [y, m] = today.split('-')
    const d1 = `${y}-${m}-01`
    const d2 = `${y}-${m}-02`
    const d3 = `${y}-${m}-03`

    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 1, createdAt: '' }] }))
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [{ unit: { id: 'u1', title: 'Unit 1', order: 1, sticker: '' }, book: { id: 'b1', name: '三年级上册' }, wordCount: 10, pack: '' }],
      }),
    )
    vi.mocked(data.useRecordingPacks).mockReturnValue(ok([]))
    vi.mocked(data.usePupilOverview).mockReturnValue(
      ok({
        daysLearned: 3,
        selfReadings: Array.from({ length: 6 }, (_, i) => ({
          day: `2026-12-2${i + 1}`, unitId: 'u1', heard: 2, total: 10, manual: 1, aloud: 0,
        })),
        calendar: [
          { day: d1, learned: true, completed: ['t1'] },
          { day: d2, learned: true, completed: [] },
          { day: d3, learned: true, completed: ['t2'] },
        ],
        words: { total: 100, mastered: 40, consolidating: 20, tricky: 5 },
        time: [{ day: d1, part: 'learn', seconds: 1200 }],
        tasks: [
          {
            id: 't-done-today',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: `${today}T08:00:00+08:00`,
            dueAt: `${addDays(today, 1)}T00:00:00+08:00`,
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'u1', modules: ['read', 'learn'] }],
            total: 1,
            done: 1,
            onTime: 1,
            inProgress: 0,
            notStarted: 0,
            accuracy: 95,
            pendingMark: 0,
            attention: [],
          },
        ],
      }),
    )
    vi.mocked(data.useStudentProgress).mockReturnValue(
      ok({
        student: { id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [{ bookId: 'b1', grantedAt: '', source: 'teacher' }], currentBookId: 'b1', lastActiveAt: null, createdAt: '' },
        totalTimeSpentMs: 1_200_000,
        books: [],
        bookTests: [],
        assignments: [],
        reviewHistory: [],
        wordStates: [],
        recentAttempts: [],
        units: [],
      } as never),
    )

    const { container } = render(
      <MemoryRouter initialEntries={['/teacher/students/s1']}>
        <Routes>
          <Route path="/teacher/students/:studentId" element={<StudentDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const self = within(screen.getByRole('region', { name: '自学' }))
    expect(self.getAllByText(/12月/).map(el => el.textContent)).toEqual(['12月26日','12月25日','12月24日','12月23日','12月22日'])
    expect(self.getAllByText('学生自己标记 1 句')).toHaveLength(5)
    fireEvent.click(self.getByText('展开全部 6 条'))
    expect(self.getByText('12月21日')).toBeTruthy()
    fireEvent.click(self.getByText('收起'))
    expect(self.queryByText('12月21日')).toBeNull()
    expect(data.useRecordingPacks).not.toHaveBeenCalled()
    expect(data.useRecordings).toHaveBeenLastCalledWith(undefined)
    expect(screen.getByRole('heading', { name: '任务' })).toBeTruthy()
    expect(screen.queryByText('ta 的任务')).toBeNull()
    // Exactly 2 dark/completed calendar days -> 打卡 2 天
    expect(container.querySelectorAll('[data-cal-state="checked"]')).toHaveLength(2)
    expect(screen.getAllByText(/打卡 2 天/).length).toBeGreaterThan(0)
    // Done task due today MUST NOT have urgent-border
    const card = container.querySelector('[data-task-id="t-done-today"]')
    expect(card?.className).not.toContain('urgent-border')
  })

  it('explains unfinished parts and keeps dictation errors distinct from learning attempts', () => {
    const items = ['read', 'learn', 'dictate'].map(module => ({
      module, unitId: 'u', dictationIds: [], completedAt: module === 'learn' ? null : '2026-02-02',
      stats: { words: [], wrongWords: module === 'dictate' ? [{ word: 'Sample', meaning: '示例', errors: 1 }] : [] },
    }))
    const recipient = { studentId: 's', nickname: '模拟', items, stats: { accuracy: 80 },
      summary: { wordDetails: ['示例', '另一义'].map(meaning => ({ text: 'sample', meaning, status: 'tricky', correct: 5, wrong: 0 })) } }
    vi.mocked(data.useTaskReport).mockReturnValue(ok({ id: 't', recipients: [recipient] }) as unknown as ReturnType<typeof data.useTaskReport>)
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb', name: '示例' }, units: [] }))
    render(<MemoryRouter initialEntries={['/teacher/tasks/t/students/s']}><Routes>
      <Route path="/teacher/tasks/:taskId/students/:studentId" element={<TaskPupilPage />} />
    </Routes></MemoryRouter>)
    expect(screen.getByText('进行中 · 单词未完成')).toBeTruthy()
    expect(screen.getByText('示例').closest('li')?.textContent).toContain('对 5 · 听写错 1')
    expect(screen.getByText('另一义').closest('li')?.textContent).not.toContain('听写错')
  })

  it.each([
    ['empty', 0, 0, null, '模拟同学'],
    ['normal', 7, 8, 600, '模拟同学'],
    ['many', 5, 40, 600, '模拟同学'],
    ['new only', 0, 15, 600, '模拟同学'],
    ['weak only', 7, 0, 600, '模拟同学'],
    ['no minutes', 1, 1, null, '模拟同学'],
    ['long name', 2, 2, 60, '模拟同学'.repeat(8)],
    ['waiting', 1, 0, 120, '模拟同学'],
    ['partial', 1, 0, 120, '模拟同学'],
    ['failed export', 1, 1, 60, '模拟同学'],
  ] as const)('report %s renders text before a single explicit export', async (scenario, weak, mastered, seconds, name) => {
    const words = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ text: prefix + i, meaning: '示例' + i }))
    const recipient = {
      studentId: 's', nickname: name, items: ['partial','waiting'].includes(scenario) ? [{module:'dictate',pendingMark:['one']}] : [],
      summary: { weakWords: words(weak, 'weak'), newWords: words(mastered, 'new'), seconds,
        wordDetails: scenario === 'normal' ? [{ text: 'sample', meaning: '示例', status: 'consolidating' }] : [],
        readings: scenario === 'normal' ? [{ heard: 10, aloud: 4, manual: 2 }] : [],
        reviewed: 3, readUnits: 1, dictationAccuracy: scenario === 'waiting' ? undefined : 82.5, dictationTotal: scenario === 'waiting' ? 0 : 40 },
    }
    if (scenario === 'empty') Object.assign(recipient.summary, { reviewed: 0, readUnits: 0, dictationAccuracy: undefined, dictationTotal: 0 })
    vi.mocked(data.useTaskReport).mockReturnValue(ok({ id: 't', recipients: [recipient] }) as unknown as ReturnType<typeof data.useTaskReport>)
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb', name: '示例' }, units: [] }))
    const drawn: string[] = []
    vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:test' } })
    const ctx = new Proxy({ roundRect: vi.fn(), measureText: () => ({ width: 40 }), fillText: (text: string) => drawn.push(text) }, {
      get: (target, k) => Reflect.get(target, k) ?? (() => {}),
    })
    const draw = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb =>
      cb(scenario === 'failed export' ? null : new Blob(['test'], { type: 'image/png' })))
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      render(<MemoryRouter initialEntries={['/teacher/reports/t?student=s']}><Routes>
        <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
      </Routes></MemoryRouter>)
      const card = screen.getByTestId('report-card-preview')
      expect(card.textContent).toContain(name)
      if (scenario === 'waiting') expect(card.textContent).toContain('听写待批改')
      else if (scenario !== 'empty') expect(card.textContent).toContain('听写正确率 · 已判 40 词83%')
      if (scenario === 'partial') expect(card.textContent).toContain('部分待批改')
      if (scenario !== 'empty') expect(card.textContent).toContain(scenario === 'normal' ? '点读10 句' : '点读1 个单元')
      expect(card.textContent?.includes('跟读4 句')).toBe(scenario === 'normal')
      expect(card.textContent?.includes('巩固中')).toBe(scenario === 'normal')
      expect(card.textContent?.includes('分钟')).toBe(seconds !== null)
      expect(card.textContent?.includes('需加强')).toBe(weak > 0)
      expect(card.textContent?.includes('新掌握')).toBe(mastered > 0)
      expect(draw).not.toHaveBeenCalled()
      const button = screen.getByRole('button', { name: '导出图片' })
      fireEvent.click(button)
      expect((button as HTMLButtonElement).disabled).toBe(true)
      if (scenario === 'failed export') {
        await screen.findByRole('alert')
        expect(download).not.toHaveBeenCalled()
      } else {
        await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1))
      }
      expect(draw).toHaveBeenCalledTimes(1)
      expect(encode).toHaveBeenCalledTimes(1)
      expect(drawn.join('')).toBe(card.textContent)
      if (scenario === 'empty') expect(ctx.roundRect).not.toHaveBeenCalledWith(48, 264, 984, 72, 34)
    } finally {
      vi.unstubAllGlobals()
      draw.mockRestore()
      encode.mockRestore()
      download.mockRestore()
    }
  })

  it('TaskReportPage omits missing summary numbers completely and shows short labels', () => {
    const today = dateInTz(new Date(), 'Asia/Shanghai')
    const emptyStats = { words: [], wrongWords: [{ unitId: 'u1', wordId: 'w1', word: 'lantern', meaning: '灯笼', errors: 2, attempts: 2, studentIds: ['s1'], spellings: [] }], accuracy: 88, responseMs: 0, leaves: 4 }
    vi.mocked(data.useTaskReport).mockReturnValue(
      ok({
        id: 't1',
        groupId: 'g1',
        groupName: '三(1)班',
        assignedAt: `${today}T08:00:00+08:00`,
        dueAt: null,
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
            nickname: '林小禾',
            assignedAt: `${today}T08:00:00+08:00`,
            note: '',
            stats: emptyStats,
            summary: {
              newWords: Array.from({ length: 8 }, (_, i) => ({ text: 'clear' + i, meaning: '甲' })),
              weakWords: Array.from({ length: 7 }, (_, i) => ({ text: 'again' + i, meaning: '乙' })),
              reviewed: 0,
              readUnits: 1,
              dictationTotal: 0,
              dictationCorrect: 0,
              seconds: 1080,
            },
            items: [],
          },
        ],
      }),
    )
    vi.mocked(data.useStudents).mockReturnValue(
      ok({ items: [{ id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' }] }),
    )
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb1', name: '示例' }, units: [] }))

    render(
      <MemoryRouter initialEntries={['/teacher/reports/t1']}>
        <Routes>
          <Route path="/teacher/reports/:taskId" element={<TaskReportPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('18 分钟')).toBeTruthy()
    expect(screen.getAllByText('8 词')).toHaveLength(2)
    expect(screen.getByText('7 词')).toBeTruthy()
    expect(screen.getAllByText(/^again[0-6]$/)).toHaveLength(7)
    expect(screen.queryByText('lantern')).toBeNull()
    expect(screen.getByText('1 个单元')).toBeTruthy()
    // Missing numbers (reviewed=0, dictationTotal=0) MUST have no row
    expect(screen.queryByText('复习')).toBeNull()
    expect(screen.queryByText('听写正确率')).toBeNull()
    expect(screen.queryByText(/叶片/)).toBeNull()
  })

  it('AssignPage 个性化布置 has no 探索功能 badge and supports personal weak-word preview & publish', async () => {
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [{ id: 'g1', name: '三(1)班', memberCount: 2, createdAt: '' }] }))
    vi.mocked(data.useStudents).mockReturnValue(
      ok({ items: [{ id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: ['g1'], books: [{ bookId: 'b1', grantedAt: '', source: 'teacher' }], currentBookId: 'b1', lastActiveAt: null, createdAt: '' }, { id: 's2', studentNumber: '102', displayName: '小竹', textbookId: 'tb1', groupIds: ['g1'], books: [], currentBookId: 'b1', lastActiveAt: null, createdAt: '' }] }),
    )
    vi.mocked(data.useCommonBooks).mockReturnValue(ok({ bookIds: ['b1'], missing: [] }))
    vi.mocked(data.useTasks).mockReturnValue(ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [], tasks: [] }))
    vi.mocked(data.useContentIndex).mockReturnValue(ok({ schemaVersion: '1.0', textbook: { id: 'tb1', name: '示例' }, units: [] }))
    vi.mocked(data.personalDictation)
      .mockResolvedValueOnce({
        previewToken: 'ptok-123',
        items: [{ studentId: 's1', name: '林小禾', words: [{ unitId: 'u1', wordId: 'w1', text: 'lantern', zh: '灯笼', pos: 'n.' }] }, { studentId: 's2', name: '小竹', words: [] }],
      })
      .mockResolvedValueOnce({
        previewToken: 'ptok-123',
        taskId: 'personal-task-9',
        items: [{ studentId: 's1', name: '林小禾', words: [{ unitId: 'u1', wordId: 'w1', text: 'lantern', zh: '灯笼', pos: 'n.' }] }, { studentId: 's2', name: '小竹', words: [] }],
      })

    render(
      <MemoryRouter initialEntries={['/teacher/assign?mode=personal']}>
        <Routes>
          <Route path="/teacher/assign" element={<AssignPage />} />
          <Route path="/teacher/tasks/:id" element={<div>personal-published</div>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.queryByText('探索功能')).toBeNull()
    expect(await screen.findByText('lantern')).toBeTruthy()
    expect(screen.getByRole('radio', { name: /三.*发布给 1 人/ })).toBeTruthy()
    expect(screen.getByText('1 人')).toBeTruthy()
    expect(screen.getByText(/跳过：小竹/)).toBeTruthy()
    expect(screen.queryByText('0 词（跳过）')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '发布给 1 人' }))
    expect(await screen.findByText('personal-published')).toBeTruthy()
    expect(data.personalDictation).toHaveBeenLastCalledWith(
      expect.objectContaining({ previewToken: 'ptok-123', count: 15, studentIds: ['s1', 's2'] }),
    )
  })

  it('StudentsPage 新建班级 checks common books live and offers one-click grant + create', async () => {
    const s1 = { id: 's1', studentNumber: '101', displayName: '林小禾', textbookId: 'tb1', groupIds: [], books: [{ bookId: 'b3a', grantedAt: '', source: 'teacher' as const }], currentBookId: 'b3a', lastActiveAt: null, createdAt: '' }
    const s2 = { id: 's2', studentNumber: '102', displayName: '张思远', textbookId: 'tb1', groupIds: [], books: [{ bookId: 'b4a', grantedAt: '', source: 'teacher' as const }], currentBookId: 'b4a', lastActiveAt: null, createdAt: '' }
    vi.mocked(data.useGroups).mockReturnValue(ok({ items: [] }))
    vi.mocked(data.useStudents).mockReturnValue(ok({ items: [s1, s2] }))
    vi.mocked(data.useTasks).mockReturnValue(ok({ rankThreshold: 3, timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [], tasks: [] }))
    vi.mocked(data.useContentIndex).mockReturnValue(
      ok({
        schemaVersion: '1.0',
        textbook: { id: 'tb1', name: '示例' },
        units: [
          { unit: { id: 'u1', title: 'U1', order: 1, sticker: '' }, book: { id: 'b3a', name: '三年级上册' }, wordCount: 10, pack: '' },
          { unit: { id: 'u2', title: 'U2', order: 1, sticker: '' }, book: { id: 'b4a', name: '四年级上册' }, wordCount: 10, pack: '' },
        ],
      }),
    )
    vi.mocked(data.useCommonBooks).mockImplementation((ids: string[]) =>
      ids.length >= 2
        ? ok({ bookIds: [], missing: [{ studentId: 's2', name: '张思远', bookIds: ['b4a'] }] })
        : ok({ bookIds: ['b3a'], missing: [] }),
    )

    render(
      <MemoryRouter initialEntries={['/teacher/students']}>
        <StudentsPage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /新建班级/ }))
    const dialog = screen.getByRole('dialog', { name: '新建班级' })
    fireEvent.change(within(dialog).getByPlaceholderText(/三年级秋季提高班/), { target: { value: '三年级提高班' } })
    fireEvent.click(within(dialog).getByLabelText(/林小禾/))
    fireEvent.click(within(dialog).getByLabelText(/张思远/))

    expect(within(dialog).getByText('班级成员需至少共享一本教材')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: '创建班级' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByRole('button', { name: /为张思远开通《三年级上册》并创建班级/ })).toBeTruthy()
  })
})
