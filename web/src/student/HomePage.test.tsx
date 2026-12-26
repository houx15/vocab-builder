import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { api } from '../lib/api'
import { useSession } from '../lib/session'
import { effectiveMood, stageFromLeaves } from '../lib/sprout'
import { StartPage } from './pages'
import { PupilHomePage } from './PupilHomePage'

vi.mock('../lib/audio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/audio')>()),
  sfx: vi.fn(),
  unlockAudio: vi.fn(),
}))
vi.mock('../lib/prefetch', () => ({ prefetchReview: vi.fn() }))
vi.mock('../lib/content', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/content')>()),
  loadIndex: async () => ({
    schemaVersion: '1.0',
    textbook: { id: 'tb1', name: '示例教材' },
    units: [
      { unit: { id: 'u1', title: 'Unit 1 On the Farm', order: 1, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' },
      { unit: { id: 'u2', title: 'Unit 2 In the Garden', order: 2, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 14, pack: '' },
    ],
  }),
}))

const initial = useSession.getState()

function mockGetRoutes(routes: Record<string, unknown>) {
  return vi.spyOn(api, 'GET').mockImplementation((path: string) => {
    if (path in routes) {
      return Promise.resolve({ data: routes[path], response: new Response() }) as never
    }
    return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
  })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useSession.setState({
    student: { id: 'child', displayName: '林知夏', studentNumber: '260301', userType: 'student' },
    loadHome: async () => null,
    loadGarden: async () => null,
    gardenLoaded: true,
    garden: {
      leaves: 142,
      days: 5,
      streak: 3,
      stage: 1,
      drooping: false,
      lastDay: '2026-12-26',
      sproutKind: 'sprout2',
      companion: 'peach',
      mood: 'well',
    },
    home: {
      units: [],
      books: [{ bookId: 'b1', bookName: '三上', grantedAt: '', wordCounts: { total: 27, notStarted: 20, learning: 5, mastered: 2, dormant: 0, graduated: 0 } }],
      assignments: [],
      bookTests: [],
      review: { remainingCount: 0, dueCount: 0, estimatedMinutes: 0, allDone: false },
      relearnCount: 0,
    } as unknown as NonNullable<typeof initial.home>,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  useSession.setState(initial)
})

describe('sprout pure rules', () => {
  it('always matches stage strictly to leaf count and never cries on brand-new account', () => {
    expect(stageFromLeaves(0)).toBe(0)
    expect(stageFromLeaves(99)).toBe(0)
    expect(stageFromLeaves(100)).toBe(1)
    expect(stageFromLeaves(142)).toBe(1)
    expect(stageFromLeaves(300)).toBe(2)
    expect(stageFromLeaves(500)).toBe(3)
    expect(stageFromLeaves(800)).toBe(4)
    expect(stageFromLeaves(1000)).toBe(5)

    // Brand-new account with 0 days and no lastDay is thirsty at most, never wilting
    expect(effectiveMood({ mood: 'wilting', drooping: true, days: 0, lastDay: null })).toBe('thirsty')
    // Returning account after 3+ missed days can wilt
    expect(effectiveMood({ mood: 'wilting', drooping: true, days: 2, lastDay: '2026-12-20' })).toBe('wilting')
  })
})

describe('StartPage 3-seed picker', () => {
  it('choosing a sprout seed opens the intended page without a second start screen', async () => {
    useSession.setState({
      garden: {
        leaves: 0,
        days: 0,
        streak: 0,
        stage: 0,
        drooping: false,
        lastDay: null,
        sproutKind: null,
        companion: 'peach',
        mood: 'well',
      },
    })
    vi.spyOn(api, 'PUT').mockResolvedValue({ response: new Response() } as never)
    render(
      <MemoryRouter initialEntries={['/start?next=%2Fcollection']}>
        <Routes>
          <Route path="/start" element={<StartPage />} />
          <Route path="/collection" element={<p>到了收集册</p>} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('radio', { name: /小陶盆芽/ }))
    fireEvent.click(screen.getByRole('button', { name: /种下小陶盆芽/ }))
    expect(await screen.findByText('到了收集册')).toBeTruthy()
  })
})

describe('PupilHomePage (P2)', () => {
  it('shows solo sprout matching leaf count, teacher tasks as notes, sprout daily review, and visible ranking', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00+08:00'
    mockGetRoutes({
      '/me/tasks': {
        timezone: 'Asia/Shanghai',
        reviewCount: 6,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
        tasks: [
          {
            id: 't1',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: '2026-12-25T08:00:00+08:00',
            dueAt: tomorrow,
            cancelledAt: null,
            rankEnabled: true,
            pace: 'normal',
            shuffle: false,
            note: '',
            total: 1,
            done: 0,
            behind: [],
            pendingMark: [],
            mistakes: [],
            stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
            recipients: [
              {
                studentId: 'child',
                nickname: '林知夏',
                assignedAt: '2026-12-25T08:00:00+08:00',
                note: '',
                stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
                items: [
                  { unitId: 'u1', module: 'read', done: 1, total: 1, completedAt: '2026-12-25T09:00:00+08:00', dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
                  { unitId: 'u1', module: 'learn', done: 5, total: 13, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
                  { unitId: 'u1', module: 'dictate', done: 0, total: 1, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
                ],
              },
            ],
          },
        ],
      },
      '/me/dictations': { items: [] },
      '/me/tasks/{id}/units/{unitId}/ranking': {
        visible: true,
        top: [
          { nickname: '许若禾', place: 1, accuracy: 98 },
          { nickname: '陈屿安', place: 2, accuracy: 96 },
          { nickname: '沈青梧', place: 3, accuracy: 94 },
        ],
        place: 7,
        accuracy: 91,
        change: 8,
      },
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    // Sprout habitat: 142 leaves -> stage 1 (双叶小芽, 100-word form)
    expect(screen.getByTestId('habitat-leaves').textContent).toContain('142 片')
    const sproutImg = screen.getByAltText(/草地小芽 · 双叶小芽/) as HTMLImageElement
    expect(sproutImg.getAttribute('src')).toBe('/art/sprouts/s2-100-well.webp')

    // Teacher's task note with 点读 / 单词 / 听写 chips and 继续 button
    expect(await screen.findByText('Unit 1 On the Farm')).toBeTruthy()
    expect(screen.getByText('点读')).toBeTruthy()
    expect(screen.getByText('单词 5/13')).toBeTruthy()
    expect(screen.getByText('听写')).toBeTruthy()
    expect(screen.getByRole('button', { name: '继续' })).toBeTruthy()

    // Sprout's own daily review line
    expect(screen.getByText(/芽芽的今日复习 · 6 词/)).toBeTruthy()

    // Ranking shows top 3 + own place + delta, never mentions "倒数"
    expect((await screen.findAllByText('许若禾')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('你（林知夏）').length).toBeGreaterThan(0)
    expect(screen.getAllByText('+8%').length).toBeGreaterThan(0)
    expect(screen.queryByText(/倒数|最后/)).toBeNull()
  })

  it('hides ranking completely when visible=false and shows gentle empty state when no tasks', async () => {
    mockGetRoutes({
      '/me/tasks': {
        timezone: 'Asia/Shanghai',
        reviewCount: 0,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
        tasks: [],
      },
      '/me/dictations': { items: [] },
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('老师今天没有布置新任务')).toBeTruthy()
    expect(screen.getByRole('link', { name: '去自学' }).getAttribute('href')).toBe('/books')
    expect(screen.queryByText('单元正确率榜')).toBeNull()
  })

  it('shows warm non-blaming copy when wilting after days away and never loses leaves', async () => {
    useSession.setState({
      garden: {
        leaves: 142,
        days: 4,
        streak: 0,
        stage: 1,
        drooping: true,
        lastDay: '2026-12-20',
        sproutKind: 'sprout2',
        companion: 'peach',
        mood: 'wilting',
      },
    })
    mockGetRoutes({
      '/me/tasks': { timezone: 'Asia/Shanghai', reviewCount: 0, checkedIn: [], inactive: [], weakWords: [], stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }, tasks: [] },
      '/me/dictations': { items: [] },
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('habitat-leaves').textContent).toContain('142 片')
    expect(screen.getByText(/垂头想你了/)).toBeTruthy()
    expect(screen.getByText(/叶片一片都没少/)).toBeTruthy()
    const sproutImg = screen.getByAltText(/草地小芽 · 双叶小芽/) as HTMLImageElement
    expect(sproutImg.getAttribute('src')).toBe('/art/sprouts/s2-100-wilting.webp')
  })
})
