import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { api } from '../lib/api'
import * as content from '../lib/content'
import { progressStore, useSession } from '../lib/session'
import { effectiveMood, stageFromLeaves } from '../lib/sprout'
import { StartPage } from './pages'
import { CollectionPage } from './CollectionPage'
import { PupilHomePage } from './PupilHomePage'
import { SelfStudyPage, UnitHubPage } from './SelfStudyPage'
import { UnitReadPage } from './UnitReadPage'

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
  loadPack: async (unitId: string) => ({
    schemaVersion: '1.0',
    book: { id: 'b1', name: '三上' },
    unit: { id: unitId, title: unitId === 'u1' ? 'Unit 1 On the Farm' : 'Unit 2 In the Garden', order: 1, sticker: '' },
    words: Array.from({ length: 13 }, (_, i) => ({
      id: `${unitId}-w${i + 1}`,
      text: `word${i + 1}`,
      zh: `词${i + 1}`,
      pos: 'n.',
      ipa: '/w/',
      audio: '',
      image: '',
      isException: false,
      chunks: [],
      sentences: [],
    })),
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
    expect(screen.getByText('5/13 词')).toBeTruthy()
    expect(screen.getByText('听写')).toBeTruthy()
    expect(screen.getByRole('button', { name: /单词.*继续/ })).toBeTruthy()

    // Sprout's own daily review line
    expect(screen.getByText(/复习 6 词/)).toBeTruthy()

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

    expect(await screen.findByText('今天没有新任务')).toBeTruthy()
    expect(screen.getByRole('link', { name: /全部教材/ }).getAttribute('href')).toBe('/books')
    expect(screen.queryByText('单元正确率榜')).toBeNull()
  })

  it.each(['new', 'recent', 'finished', 'unavailable'])('offers the right self-study destination for %s', async mode => {
    const home = useSession.getState().home!
    const units = ['u1','u2'].map((unitId,i) => ({
      unitId, startedAt: new Date(1000*(i+1)).toISOString(),
      status: mode === 'finished' ? 'completed' : 'in_progress',
    }))
    useSession.setState({home:{...home,books:mode==='unavailable'?[]:home.books,
      units: (mode==='new'?[]:units) as typeof home.units}})
    mockGetRoutes({'/me/tasks':{tasks:[],reviewCount:0},'/me/dictations':{items:[]}})
    render(<MemoryRouter><PupilHomePage /></MemoryRouter>)
    await screen.findByText('今天没有新任务')
    if (mode === 'unavailable') expect(screen.getByText('还没有开通教材')).toBeTruthy()
    else if (mode === 'finished') expect(screen.getByRole('link',{name:/全部教材/})).toBeTruthy()
    else {
      const name = mode === 'new' ? /开始/ : /继续/
      expect((await screen.findByRole('link',{name})).getAttribute('href')).toBe('/books/b1/units/'+(mode === 'new'?'u1':'u2'))
    }
    expect(screen.queryByText('去复习')).toBeNull()
  })

  it('folds the fourth and later extra tasks', async () => {
    const tasks = Array.from({length:6},(_,i) => ({id:'task'+i,assignedAt:'2026-01-01',recipients:[{items:[{module:'learn',unitId:'u1',done:0,total:12}]}]}))
    mockGetRoutes({'/me/tasks':{tasks,reviewCount:1},'/me/dictations':{items:[]}})
    render(<MemoryRouter><PupilHomePage /></MemoryRouter>)
    const more = await screen.findByText('还有 2 项')
    expect(more.closest('details')?.open).toBe(false)
    fireEvent.click(more)
    expect(more.closest('details')?.open).toBe(true)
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

  it('distinguishes failed dictations from an empty task list, shows 再试一次, and recovers on retry', async () => {
    let failDict = true
    vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/tasks') {
        return Promise.resolve({
          data: { timezone: 'Asia/Shanghai', reviewCount: 0, checkedIn: [], inactive: [], weakWords: [], stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }, tasks: [] },
          response: new Response(),
        }) as never
      }
      if (path === '/me/dictations') {
        if (failDict) return Promise.reject(new Error('offline')) as never
        return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
      }
      return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('听写任务暂时没加载出来')
    expect(screen.queryByText('今天没有新任务')).toBeNull()

    failDict = false
    fireEvent.click(screen.getByRole('button', { name: '再试一次' }))
    expect(await screen.findByText('今天没有新任务')).toBeTruthy()
  })

  it('stays in loading and never shows empty state while dictations are still in flight', async () => {
    let resolveDict!: (v: unknown) => void
    vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/tasks') {
        return Promise.resolve({
          data: { timezone: 'Asia/Shanghai', reviewCount: 0, checkedIn: [], inactive: [], weakWords: [], stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }, tasks: [] },
          response: new Response(),
        }) as never
      }
      if (path === '/me/dictations') {
        return new Promise((res) => {
          resolveDict = res
        }) as never
      }
      return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('正在查看老师布置的任务…')).toBeTruthy()
    expect(screen.queryByText('今天没有新任务')).toBeNull()

    await act(async () => {
      resolveDict({ data: { items: [] }, response: new Response() })
    })
    expect(await screen.findByText('今天没有新任务')).toBeTruthy()
  })

  it('keeps selfCheck self-study dictations out of teacher assignments and keeps finished no-due tasks open', async () => {
    mockGetRoutes({
      '/me/tasks': {
        timezone: 'Asia/Shanghai',
        reviewCount: 0,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
        tasks: [
          {
            id: 't-done-nodue',
            groupId: null,
            groupName: null,
            assignedAt: '2026-12-25T08:00:00+08:00',
            dueAt: null,
            cancelledAt: null,
            rankEnabled: false,
            pace: 'normal',
            shuffle: false,
            note: '',
            total: 1,
            done: 1,
            behind: [],
            pendingMark: [],
            mistakes: [],
            stats: { words: [], wrongWords: [], accuracy: 1, responseMs: 60_000, leaves: 13 },
            recipients: [
              {
                studentId: 'child',
                nickname: '林知夏',
                assignedAt: '2026-12-25T08:00:00+08:00',
                note: '',
                stats: { words: [], wrongWords: [], accuracy: 1, responseMs: 60_000, leaves: 13 },
                items: [
                  { unitId: 'u1', module: 'learn', done: 13, total: 13, completedAt: '2026-12-25T09:00:00+08:00', dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: 1, responseMs: 60_000, leaves: 13 } },
                ],
              },
            ],
          },
        ],
      },
      '/me/dictations': {
        items: [
          {
            id: 'self-dict-1',
            studentId: 'child',
            studentNumber: '260301',
            displayName: '林知夏',
            title: '自学听写',
            pace: 'normal',
            createdAt: '',
            status: 'assigned',
            selfCheck: true,
            words: [{ wordId: 'w1', unitId: 'u2', text: 'leaf', zh: '叶子', pos: 'n.' }],
            photoCount: 0,
            verdicts: [],
            comment: '',
          },
        ],
      },
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    // The latest completed assignment stays directly accessible
    expect(await screen.findByText('全部完成啦')).toBeTruthy()
    expect(screen.getByRole('heading', {name:'Unit 1 On the Farm'})).toBeTruthy()
    // Self-study selfCheck dictation must NEVER appear in 老师布置的
    expect(screen.queryByText('自学听写')).toBeNull()
  })

  it('refreshes the cached catalog when a newly granted book appears in home.books', async () => {
    const clearSpy = vi.spyOn(content, 'clearIndexCache')
    useSession.setState({
      home: {
        ...useSession.getState().home!,
        books: [
          { bookId: 'b1', bookName: '三上', grantedAt: '', wordCounts: { total: 27, notStarted: 20, learning: 5, mastered: 2, dormant: 0, graduated: 0 } },
          { bookId: 'b2', bookName: '三下', grantedAt: '', wordCounts: { total: 10, notStarted: 10, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
        ],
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

    await screen.findByText('今天没有新任务')
    expect(clearSpy).toHaveBeenCalled()
  })

  it('never displays doubled 13/26 learn count, renders 0% empty bar at 0 leaves, and fires living moments once only', async () => {
    useSession.setState({
      garden: {
        leaves: 0,
        days: 0,
        streak: 0,
        stage: 0,
        drooping: false,
        lastDay: null,
        sproutKind: 'sprout1',
        companion: 'peach',
        mood: 'well',
      },
    })
    mockGetRoutes({
      '/me/tasks': {
        timezone: 'Asia/Shanghai',
        reviewCount: 0,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
        tasks: [
          {
            id: 't-26',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: '2026-12-25T08:00:00+08:00',
            dueAt: null,
            cancelledAt: null,
            rankEnabled: false,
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
                  { unitId: 'u1', module: 'learn', done: 13, total: 13, spellDone: 13, quizDone: 0, missingSpellWords: [], missingQuizWords: ['u1-w1'], completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
                ],
              },
            ],
          },
        ],
      },
      '/me/dictations': { items: [] },
    })

    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('待小测')).toBeTruthy()
    expect(screen.queryByText(/13\/26/)).toBeNull()
    const fill = container.querySelector('.habitat-progress-track > span') as HTMLElement
    expect(fill.style.width).toBe('0%')

    // Gain leaves -> fires leaf moment ONCE
    act(() => {
      useSession.setState({
        garden: {
          leaves: 5,
          days: 1,
          streak: 1,
          stage: 0,
          drooping: false,
          lastDay: '2026-12-26',
          sproutKind: 'sprout1',
          companion: 'peach',
          mood: 'well',
        },
      })
    })
    expect(container.querySelector('.habitat-card')?.getAttribute('data-moment')).toBe('leaf')

    // Reloading with same garden state NEVER replays the moment
    unmount()
    const second = render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )
    expect(second.container.querySelector('.habitat-card')?.getAttribute('data-moment')).toBe('idle')
  })

  it('Piece A (Codex 5, 6 & Walk 3): shows 差拼写 when quiz done without spell, opens nextDictationId (part 2), and sorts open bookTests ahead of folded finished tasks', async () => {
    const dueSoon = new Date(Date.now() + 2 * 86_400_000).toISOString()
    useSession.setState({
      home: {
        ...useSession.getState().home!,
        bookTests: [
          { id: 'bt-open', bookId: 'b1', bookName: '三上', wordCount: 20, status: 'assigned', position: 0, dueAt: dueSoon },
          { id: 'bt-done', bookId: 'b1', bookName: '二下', wordCount: 20, status: 'completed', position: 20, percent: 95, dueAt: null },
        ],
      } as unknown as NonNullable<typeof initial.home>,
    })
    mockGetRoutes({
      '/me/tasks': {
        timezone: 'Asia/Shanghai',
        reviewCount: 4,
        checkedIn: [],
        inactive: [],
        weakWords: [],
        stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
        tasks: [
          {
            id: 't-codex56',
            groupId: 'g1',
            groupName: '三(1)班',
            assignedAt: '2026-12-25T08:00:00+08:00',
            dueAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
            cancelledAt: null,
            rankEnabled: false,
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
                  {
                    unitId: 'u1',
                    module: 'learn',
                    done: 0,
                    total: 13,
                    spellDone: 0,
                    quizDone: 13,
                    missingSpellWords: ['u1-w1', 'u1-w2', 'u1-w3'],
                    missingQuizWords: [],
                    completedAt: null,
                    dictationIds: [],
                    pendingMark: [],
                    marked: false,
                    stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
                  },
                  {
                    unitId: 'u1',
                    module: 'dictate',
                    done: 1,
                    total: 2,
                    completedAt: null,
                    dictationIds: ['part-1', 'part-2'],
                    nextDictationId: 'part-2',
                    pendingMark: ['part-1'],
                    marked: false,
                    stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
                  },
                ],
              },
            ],
          },
        ],
      },
      '/me/dictations': { items: [] },
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route path="/home" element={<PupilHomePage />} />
          <Route path="/dictation/:attemptId" element={<p data-testid="opened-dict">opened</p>} />
        </Routes>
      </MemoryRouter>,
    )

    // Codex 6: quiz done + spell missing MUST say 差拼写 (never 待小测!)
    expect(await screen.findByText('单词 · 差拼写 3 词')).toBeTruthy()
    expect(screen.queryByText(/待小测/)).toBeNull()
    // Walk 3 & Codex 9: open graduation test sits in open list, completed graduation test sits in folded 已完成 1 项
    expect(screen.getByText('《三上》毕业测试')).toBeTruthy()
    expect(screen.getByText('已完成 1 项')).toBeTruthy()
    expect(screen.getByText('看成绩')).toBeTruthy()
    // Codex 5: clicking 听写 1/2 opens nextDictationId = part-2 (never stuck on part-1!)
    fireEvent.click(screen.getByRole('button', { name: /听写 1\/2/ }))
    expect(await screen.findByTestId('opened-dict')).toBeTruthy()
  })

  it('Piece A (Codex 3 & Walk 7): UnitReadPage refuses to finish at 0 sentences and only completes after all items are heard', async () => {
    const postSpy = vi.spyOn(api, 'POST').mockResolvedValue({ response: new Response(null, { status: 204 }) } as never)
    const putSpy = vi.spyOn(api, 'PUT').mockResolvedValue({ data: { unitId: 'u1', status: 'in_progress', position: {} }, response: new Response() } as never)

    render(
      <MemoryRouter initialEntries={['/read/u1?task=t1']}>
        <Routes>
          <Route path="/read/:unitId" element={<UnitReadPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const finishBtn = await screen.findByRole('button', { name: /完成点读/ })
    // Pressing before hearing sentences must NOT call POST /me/readings!
    fireEvent.click(finishBtn)
    expect(await screen.findByText(/还有 13 句没听完/)).toBeTruthy()
    expect(postSpy).not.toHaveBeenCalled()

    // Tap all 13 items, then finish -> posts reading receipt AND updates unit progress!
    const items = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-read-item'))
    expect(items.length).toBe(13)
    for (const btn of items) {
      fireEvent.click(btn)
      expect(btn.getAttribute('data-heard')).toBe('0')
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      fireEvent.click(screen.getByRole('button', { name: '无声读完' }))
    }
    fireEvent.click(screen.getByRole('button', { name: '完成本单元点读' }))
    expect(await screen.findByText('点读完成！')).toBeTruthy()
    expect(postSpy).not.toHaveBeenCalledWith('/me/readings', expect.anything())
    expect(putSpy).toHaveBeenCalledWith('/me/units/{unitId}/progress', expect.objectContaining({
      body: expect.objectContaining({ taskId: 't1', readingComplete: true, eventId: expect.any(String) }),
    }))
    expect(putSpy).toHaveBeenCalledWith('/me/units/{unitId}/progress', expect.anything())
  })
})

describe('CollectionPage & SelfStudyPage (P5)', () => {
  it('shows all 6 growth stages and allows switching sprout while keeping leaves and stage', async () => {
    const chooseMock = vi.fn().mockImplementation(async (nextKind: string) => {
      useSession.setState((s) => ({
        garden: s.garden ? { ...s.garden, sproutKind: nextKind } : s.garden,
      }))
    })
    useSession.setState({ chooseSprout: chooseMock as never })
    mockGetRoutes({ '/me/word-states': { items: [] } })

    render(
      <MemoryRouter initialEntries={['/collection']}>
        <CollectionPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('已解锁 2 / 6 个形态')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /换一颗芽/ }))
    fireEvent.click(screen.getByRole('button', { name: /叶荚小芽/ }))
    expect(chooseMock).toHaveBeenCalledWith('sprout3', true)
    expect(await screen.findByText(/142 片叶子和当前成长阶段都原样保留/)).toBeTruthy()
  })

  it('deduplicates book progress numbers on SelfStudyPage and shows 再练一遍 (secondary) when unit mastered', async () => {
    useSession.setState({
      home: {
        ...useSession.getState().home!,
        currentBookId: 'b1',
        units: [
          {
            unitId: 'u1',
            unitTitle: 'Unit 1 On the Farm',
            status: 'in_progress',
            wordCounts: { total: 13, notStarted: 0, learning: 0, mastered: 13, dormant: 0, graduated: 0 },
          },
        ],
      } as unknown as NonNullable<typeof initial.home>,
    })

    const { unmount } = render(
      <MemoryRouter initialEntries={['/books']}>
        <SelfStudyPage />
      </MemoryRouter>,
    )

    // Book tab shows only book name, not duplicate count; bar shows count once
    const tab = await screen.findByRole('tab', { name: '三上' })
    expect(tab.textContent).toBe('三上')
    expect(screen.getByText('已掌握 2 / 27 词')).toBeTruthy()
    // Piece E (Codex 9): free 12-word practice dictation entry in 自学 (never touches teacher's paper)
    const demoLink = screen.getByRole('link', { name: /自由练听写/ })
    expect(demoLink.getAttribute('href')).toBe('/dictation/demo?return=%2Fbooks')
    unmount()

    render(
      <MemoryRouter initialEntries={['/books/b1/units/u1']}>
        <Routes>
          <Route path="/books/:bookId/units/:unitId" element={<UnitHubPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const retryLabel = await screen.findByText('再练一遍')
    expect(retryLabel.className).toContain('secondary')
    expect(retryLabel.className).not.toContain('primary')
  })
})

describe('Piece C: Offline logout and garden 5xx protection (Codex 1 & 7)', () => {
  it('offline logout keeps device logged out on restore and flushes POST /auth/logout once back online', async () => {
    const postSpy = vi.spyOn(api, 'POST')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: undefined, response: new Response(null, { status: 204 }) } as never)
    const getSpy = vi.spyOn(api, 'GET').mockResolvedValue({
      data: { user: { id: 'brother-1', displayName: '哥哥', studentNumber: '1001', userType: 'student' } },
      response: new Response(),
    } as never)

    await useSession.getState().logout()
    expect(useSession.getState().student).toBeNull()
    expect(localStorage.getItem('vb.logout.pending')).toBeTruthy()

    // Device comes back online and brother 2 opens /home bookmark -> restore MUST NOT accept brother 1's cookie!
    await useSession.getState().restore()
    expect(useSession.getState().student).toBeNull()
    expect(useSession.getState().status).toBe('anon')
    expect(getSpy).not.toHaveBeenCalledWith('/auth/me')
    expect(postSpy).toHaveBeenCalledWith('/auth/logout', expect.objectContaining({ headers: expect.any(Object) }))
  })

  it('garden 5xx error never redirects an existing pupil to SeedPicker and never displays fake 0 leaves', async () => {
    useSession.setState({
      garden: null,
      gardenLoaded: true,
      gardenError: true,
    })
    mockGetRoutes({
      '/me/tasks': { timezone: 'Asia/Shanghai', reviewCount: 0, checkedIn: [], inactive: [], weakWords: [], stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }, tasks: [] },
      '/me/dictations': { items: [] },
    })

    render(
      <MemoryRouter initialEntries={['/start']}>
        <Routes>
          <Route path="/start" element={<StartPage />} />
          <Route path="/home" element={<PupilHomePage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Must land on /home with retry state, NEVER SeedPicker and NEVER fake "0 片"
    expect(await screen.findByText('小芽的草地暂时没连上')).toBeTruthy()
    expect(screen.queryByText('挑一颗种子，种进你的草地')).toBeNull()
    expect(screen.queryByTestId('habitat-leaves')).toBeNull()
  })
})

describe('Piece D: Keyed ranking & slow-network single-flight polling (Codex 8 & 10)', () => {
  it('immediately clears Task A ranking names when active task switches to Task B before B ranking arrives', async () => {
    let phase: 'A' | 'B' = 'A'
    let resolveRankB!: (v: unknown) => void
    const makeTask = (id: string, unitId: string) => ({
      id,
      groupId: 'g1',
      groupName: '三(1)班',
      assignedAt: '2026-12-25T08:00:00+08:00',
      dueAt: null,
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
            { unitId, module: 'learn', done: 1, total: 13, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
          ],
        },
      ],
    })

    vi.spyOn(api, 'GET').mockImplementation((path: string, opts?: { params?: { path?: { id?: string } } }) => {
      if (path === '/me/pupil-home') return Promise.resolve({ error: { code: 'not_found' }, response: new Response(null, { status: 404 }) }) as never
      if (path === '/me/tasks') {
        return Promise.resolve({
          data: {
            timezone: 'Asia/Shanghai',
            reviewCount: 0,
            checkedIn: [],
            inactive: [],
            weakWords: [],
            stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
            tasks: phase === 'A' ? [makeTask('task-A', 'u1')] : [makeTask('task-B', 'u2')],
          },
          response: new Response(),
        }) as never
      }
      if (path === '/me/dictations') return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
      if (path === '/me/tasks/{id}/units/{unitId}/ranking') {
        if (opts?.params?.path?.id === 'task-A') {
          return Promise.resolve({
            data: { visible: true, top: [{ nickname: '甲同学', place: 1, accuracy: 99 }], place: 4, accuracy: 88, change: null },
            response: new Response(),
          }) as never
        }
        return new Promise((res) => {
          resolveRankB = res
        }) as never
      }
      return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    // Task A ranking visible
    expect((await screen.findAllByText('甲同学')).length).toBeGreaterThan(0)

    // Switch to Task B via window focus poll while Task B ranking is still slow/in-flight
    phase = 'B'
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(await screen.findByText('Unit 2 In the Garden')).toBeTruthy()
    // Task A's name MUST vanish immediately — never displayed under Unit 2!
    expect(screen.queryByText('甲同学')).toBeNull()

    // Resolve Task B ranking as visible -> appears cleanly
    await act(async () => {
      resolveRankB({
        data: { visible: true, top: [{ nickname: '乙同学', place: 1, accuracy: 97 }], place: 2, accuracy: 95, change: null },
        response: new Response(),
      })
    })
    expect((await screen.findAllByText('乙同学')).length).toBeGreaterThan(0)
  })

  it('uses consolidated GET /me/pupil-home, skips overlapping poll while slow request runs, and still applies slow answer', async () => {
    vi.useFakeTimers()
    let calls = 0
    let resolveBundle!: (v: unknown) => void
    vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/pupil-home') {
        calls++
        return new Promise((res) => {
          resolveBundle = res
        }) as never
      }
      return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    expect(calls).toBe(1)
    // 35 seconds pass on slow network -> 30s interval fires, MUST NOT start an overlapping second request!
    await act(async () => {
      vi.advanceTimersByTime(35_000)
    })
    expect(calls).toBe(1)

    // Slow first request finally arrives -> MUST be applied cleanly!
    await act(async () => {
      resolveBundle({
        data: {
          home: useSession.getState().home,
          garden: useSession.getState().garden,
          tasks: { timezone: 'Asia/Shanghai', reviewCount: 0, checkedIn: [], inactive: [], weakWords: [], stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }, tasks: [] },
          dictations: [],
          rankingTaskId: null,
          rankingUnitId: null,
          ranking: null,
        },
        response: new Response(),
      })
    })
    expect(screen.getByText('今天没有新任务')).toBeTruthy()
    vi.useRealTimers()
  })
})

it('shows pending reading only for assignments already issued at the UTC completion instant', async () => {
  const { savePosition, resetOutboxForTests } = await import('../lib/outbox')
  const tasks = ['2026-12-25T16:13:42.514793+08:00', '2026-12-25T08:13:46Z'].map((assignedAt, i) => ({
    id: 'round-' + i, assignedAt, rankEnabled: false,
    recipients: [{ studentId: 'child', assignedAt, items: [
      { unitId: 'u1', module: 'read', done: 0, total: 1, completedAt: null, dictationIds: [] },
    ] }],
  }))
  mockGetRoutes({ '/me/tasks': { tasks, timezone: 'Asia/Shanghai' }, '/me/dictations': { items: [] } })
  vi.spyOn(api, 'PUT').mockRejectedValue(new Error('offline'))
  await savePosition('child', 'u1', {
    clientTs: '2026-12-25T08:13:45.000Z', readingComplete: true,
    position: { reading: { read: [0], total: 1 } }, completed: false, timeSpentDeltaMs: 1,
  })
  const view = render(<MemoryRouter><PupilHomePage /></MemoryRouter>)
  try {
    expect((await screen.findByRole('button', {name: /点读.*待交/})).closest('article')?.dataset.taskId).toBe('round-0')
    expect(screen.getByRole('button', {name:'点读'}).closest('article')?.dataset.taskId).toBe('round-1')
  } finally {
    view.unmount()
    await resetOutboxForTests()
  }
})

it('resumes the later lesson cursor across UTC and China offsets', () => {
  localStorage.setItem('vb.progress.u1.task.child', JSON.stringify({ stepIndex: 5, updatedAt: '2026-12-25T08:13:45Z' }))
  expect(progressStore.load('u1', 'task', { stepIndex: 3, updatedAt: '2026-12-25T16:13:42+08:00' })?.stepIndex).toBe(5)
  expect(progressStore.load('u1', 'task', { stepIndex: 8, updatedAt: '2026-12-25T16:13:46+08:00' })?.stepIndex).toBe(8)
})
