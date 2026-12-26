import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { useSession } from '../lib/session'
import { moodSubtitle, nextStageInfo } from '../lib/sprout'
import { BANK_PRACTICE_CONTEXT } from './bankPractice'
import { ClassRankingCard } from './ClassRankingCard'
import { SproutAlbumSection } from './CollectionPage'
import { GrowthPage } from './GrowthPage'
import { PupilHomePage } from './PupilHomePage'
import { StudyRecordTab } from './StudyRecordTab'

vi.mock('../lib/audio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/audio')>()),
  play: vi.fn().mockResolvedValue(undefined),
  stopAudio: vi.fn(),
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
      { unit: { id: 'u2', title: 'Unit 2 In the Garden', order: 2, sticker: '' }, book: { id: 'b1', name: '三上' }, wordCount: 13, pack: '' },
    ],
  }),
  loadPack: async (unitId: string) => ({
    schemaVersion: '1.0',
    packVersion: '1',
    textbook: { id: 'tb1', name: '示例教材' },
    book: { id: 'b1', name: '三上' },
    unit: { id: unitId, title: unitId === 'u1' ? 'Unit 1 On the Farm' : 'Unit 2 In the Garden', order: 1, sticker: null },
    words: [
      {
        id: 'w-blossom',
        text: 'blossom',
        zh: '花朵',
        pos: 'n.',
        audio: '/a/blossom.mp3',
        image: null,
        isException: false,
        phonics: [{ text: 'bl', kind: 'consonant' }, { text: 'o', kind: 'vowel' }],
        readingChunks: ['blos', 'som'],
        exampleSentenceId: null,
      },
    ],
    texts: [],
    phonemeAudio: {},
    letterAudio: {},
  }),
}))

const initial = useSession.getState()

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useSession.setState({
    student: { id: 'stu1', displayName: '林知夏', studentNumber: '260301', userType: 'student' },
    loadHome: async () => null,
    loadGarden: async () => null,
    gardenLoaded: true,
    garden: {
      leaves: 142,
      days: 14,
      streak: 5,
      stage: 1,
      drooping: false,
      lastDay: '2026-12-26',
      sproutKind: 'sprout2',
      companion: 'peach',
      mood: 'well',
    },
    home: {
      units: [],
      books: [{ bookId: 'b1', bookName: '三上', grantedAt: '', wordCounts: { total: 26, notStarted: 10, learning: 6, mastered: 10, dormant: 0, graduated: 0 } }],
      assignments: [],
      bookTests: [],
      review: { remainingCount: 0, dueCount: 0, estimatedMinutes: 0, allDone: false },
      relearnCount: 0,
      learningConfig: {
        groupSize: 5,
        blankRounds: 2,
        personalBlankThreshold: 0.4,
        personalBlankMinAttempts: 2,
        assembleExtraBlocks: 2,
        relearnStages: ['S2', 'S3', 'S5'],
        attemptsFlushCount: 5,
        attemptsBatchMax: 50,
        errorStats: { byGrapheme: [], byBlockType: [] },
      },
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

describe('ClassRankingCard (Version B & all states)', () => {
  it('renders nothing when both lists are switched off', () => {
    const { container } = render(
      <ClassRankingCard
        unitRanking={{ rankEnabled: false, threshold: 3, visible: false, top: [], place: null, accuracy: null, change: null }}
        unitTitle="Unit 1"
        weeklyRanking={{ rankEnabled: false, threshold: 3, visible: false, top: [], myWords: 0, myPlace: null, deltaFromLastWeek: 0 }}
        displayName="林知夏"
        sproutKind="sprout2"
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('shows waiting state with own private accuracy when rankEnabled=true and visible=false', () => {
    render(
      <ClassRankingCard
        unitRanking={{ rankEnabled: true, threshold: 3, visible: false, top: [], place: null, accuracy: 92, change: null }}
        unitTitle="Unit 1"
        weeklyRanking={{ rankEnabled: true, threshold: 3, visible: false, top: [], myWords: 4, myPlace: null, deltaFromLastWeek: 0 }}
        displayName="林知夏"
        sproutKind="sprout2"
      />,
    )
    expect(screen.getByText('你的正确率 92%')).toBeTruthy()
    expect(screen.getByText('满 3 人完成后开榜')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: '本周新词' }))
    expect(screen.getByText('本周已收 4 个新词')).toBeTruthy()
    expect(screen.getByText('满 3 人学新词后开榜')).toBeTruthy()
  })

  it('uses isMe for tied places & duplicate nicknames and switches cleanly to 本周新词 with own place outside top 3', () => {
    render(
      <ClassRankingCard
        unitRanking={{
          rankEnabled: true,
          threshold: 3,
          visible: true,
          top: [
            { nickname: '林知夏', place: 1, accuracy: 100, isMe: false },
            { nickname: '麦粒', place: 1, accuracy: 100, isMe: false },
            { nickname: '小舟', place: 3, accuracy: 92, isMe: false },
          ],
          place: 4,
          accuracy: 85,
          change: 8,
        }}
        unitTitle="Unit 1 On the Farm"
        weeklyRanking={{
          rankEnabled: true,
          threshold: 3,
          visible: true,
          top: [
            { nickname: '云朵', words: 14, place: 1, isMe: false },
            { nickname: '麦粒', words: 14, place: 1, isMe: false },
            { nickname: '小舟', words: 11, place: 3, isMe: false },
          ],
          myWords: 8,
          myPlace: 4,
          deltaFromLastWeek: 2,
        }}
        displayName="林知夏"
        sproutKind="sprout2"
      />,
    )

    // Duplicate nickname at place 1 is NOT marked as "你" because isMe=false; real pupil sits at place 4!
    expect(screen.getByText('林知夏')).toBeTruthy()
    expect(screen.getByText('你（林知夏）')).toBeTruthy()
    expect(screen.getByText('+8%')).toBeTruthy()

    // Switch leaf to 本周新词 (no duplicate foot line or repeated 本周 chip)
    fireEvent.click(screen.getByRole('tab', { name: '本周新词' }))
    expect(screen.getByText('云朵')).toBeTruthy()
    expect(screen.getAllByText('14 词')).toHaveLength(2)
    expect(screen.getByText('8 词')).toBeTruthy()
    expect(screen.getByText('+2')).toBeTruthy()
    expect(screen.queryByText(/比上周多学/)).toBeNull()
    expect(screen.queryByText('周一至周日')).toBeNull()
    expect(screen.queryByText('本周')).toBeNull()
  })

  it('PupilHomePage loads both lists via ONE GET /me/pupil-home request without extra ranking fetches', async () => {
    const getSpy = vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/pupil-home') {
        return Promise.resolve({
          data: {
            home: useSession.getState().home,
            garden: useSession.getState().garden,
            tasks: {
              timezone: 'Asia/Shanghai',
              reviewCount: 0,
              checkedIn: [],
              inactive: [],
              weakWords: [],
              stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
              tasks: [
                {
                  id: 't1',
                  groupId: 'g1',
                  groupName: '三(1)',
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
                      studentId: 'stu1',
                      nickname: '林知夏',
                      assignedAt: '2026-12-25T08:00:00+08:00',
                      note: '',
                      stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 },
                      items: [
                        { unitId: 'u1', module: 'learn', done: 5, total: 13, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
                      ],
                    },
                  ],
                },
              ],
            },
            dictations: [],
            rankingTaskId: 't1',
            rankingUnitId: 'u1',
            ranking: { rankEnabled: true, threshold: 3, visible: false, top: [], accuracy: 92, place: null, change: null },
            weeklyRanking: {
              rankEnabled: true,
              threshold: 3,
              visible: true,
              top: [
                { nickname: '云朵', words: 14, place: 1, isMe: false },
                { nickname: '麦粒', words: 12, place: 2, isMe: false },
                { nickname: '小舟', words: 10, place: 3, isMe: false },
              ],
              myWords: 8,
              myPlace: 4,
              deltaFromLastWeek: 3,
            },
          },
          response: new Response(),
        }) as never
      }
      return Promise.resolve({ data: {}, response: new Response() }) as never
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <PupilHomePage />
      </MemoryRouter>,
    )

    expect((await screen.findAllByText('云朵')).length).toBeGreaterThan(0)
    const calledPaths = getSpy.mock.calls.map((c) => c[0])
    expect(calledPaths).toEqual(['/me/pupil-home'])
  })
})

describe('GrowthPage (学习记录, 单词银行, 小芽相册)', () => {
  it('filters calendar days, avoids duplicate counts, shows inviting single-sprout empty month, opens word history, reveals 错词 rule only on request, and starts practice', async () => {
    vi.spyOn(api, 'GET').mockImplementation((path: string, opts?: { params?: { query?: { month?: string } } }) => {
      if (path === '/me/study-log') {
        const m = opts?.params?.query?.month ?? '2026-12'
        if (m === '2026-11') {
          return Promise.resolve({ data: { month: m, totalDays: 14, days: [], events: [] }, response: new Response() }) as never
        }
        return Promise.resolve({
          data: {
            month: m,
            totalDays: 14,
            days: [
              { date: `${m}-25`, level: 'milestone', leavesEarned: 8 },
              { date: `${m}-24`, level: 'normal', leavesEarned: 2 },
            ],
            events: [
              { date: `${m}-25`, type: 'learn', unitId: 'u1', wordsLearned: 8, quizCorrect: 11, quizTotal: 13 },
              { date: `${m}-25`, type: 'review', correctCount: 10, totalCount: 11 },
              { date: `${m}-24`, type: 'read', unitId: 'u2' },
            ],
          },
          response: new Response(),
        }) as never
      }
      if (path === '/me/word-bank') {
        return Promise.resolve({
          data: {
            summary: { total: 2, mastered: 1, consolidating: 0, tricky: 1 },
            items: [
              {
                wordId: 'w-sunny',
                unitId: 'u1',
                bookId: 'b1',
                text: 'sunny',
                pos: 'adj.',
                zh: '晴朗的',
                status: 'mastered',
                wrongCount: 0,
                totalCount: 4,
                firstLearnedAt: '2026-12-20T09:00:00Z',
                nextReviewAt: null,
                hasLeaf: true,
              },
              {
                wordId: 'w-blossom',
                unitId: 'u2',
                bookId: 'b1',
                text: 'blossom',
                pos: 'n.',
                zh: '花朵',
                status: 'tricky',
                wrongCount: 2,
                totalCount: 5,
                firstLearnedAt: '2026-12-18T09:00:00Z',
                nextReviewAt: '2026-12-28T00:00:00Z',
                hasLeaf: true,
              },
            ],
          },
          response: new Response(),
        }) as never
      }
      if (path === '/me/word-bank/{wordId}/history') {
        return Promise.resolve({
          data: {
            totalAttempts: 5,
            correctCount: 3,
            wrongCount: 2,
            firstLearnedAt: '2026-12-18T09:00:00Z',
            nextReviewAt: '2026-12-28T00:00:00Z',
            events: [
              { occurredAt: '2026-12-25T10:00:00Z', kind: 'learn', correct: false, typedAnswer: 'blosom' },
              { occurredAt: '2026-12-24T10:00:00Z', kind: 'review', correct: true },
            ],
          },
          response: new Response(),
        }) as never
      }
      return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
    })

    function ReviewProbe() {
      const loc = useLocation()
      const state = loc.state as { practiceWords?: { wordId: string }[]; repeat?: number } | null
      return (
        <div data-testid="review-probe">
          {state?.practiceWords?.map((w) => w.wordId).join(',')}|repeat={state?.repeat}
        </div>
      )
    }

    render(
      <MemoryRouter initialEntries={['/growth']}>
        <Routes>
          <Route path="/growth" element={<GrowthPage />} />
          <Route path="/review" element={<ReviewProbe />} />
        </Routes>
      </MemoryRouter>,
    )

    // 1. Study Record: no repeated scores (85% without 11/13, 答对 10/11 once), clicking day 24 filters cleanly
    expect(await screen.findByText(/单词 · Unit 1 On the Farm/)).toBeTruthy()
    expect(screen.getByText('测验 85%')).toBeTruthy()
    expect(screen.queryByText('测验 11/13')).toBeNull()
    expect(screen.getAllByText(/10\/11/)).toHaveLength(1)
    expect(screen.getByText(/点读 · Unit 2 In the Garden/)).toBeTruthy()

    const day24 = document.querySelector('[data-cal-date$="-24"]') as HTMLButtonElement
    fireEvent.click(day24)
    expect(screen.queryByText(/单词 · Unit 1 On the Farm/)).toBeNull()
    expect(screen.getByText(/点读 · Unit 2 In the Garden/)).toBeTruthy()

    // Turning to empty previous month shows ONE sprout (calendar banner hidden), ONE sentence, ONE button
    fireEvent.click(screen.getByRole('button', { name: '上个月' }))
    expect(await screen.findByTestId('study-record-empty')).toBeTruthy()
    expect(document.querySelector('.growth-cal-banner')).toBeNull()
    expect(screen.getByRole('button', { name: '回到本月' })).toBeTruthy()

    // 2. Switch to Word Bank: 错词 sorted FIRST, no duplicate counts in banner, rule hidden until asked
    fireEvent.click(screen.getByRole('tab', { name: /单词银行/ }))
    const cards = await screen.findAllByRole('button', { name: /blossom|sunny/ })
    expect(cards[0].textContent).toContain('blossom')
    expect(screen.getAllByText(/很熟 1/)).toHaveLength(1)
    expect(screen.queryByText(/常错/)).toBeNull()

    expect(screen.queryByText(/连续答对 2 次/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '错词规则' }))
    expect(screen.getByText(/连续答对 2 次/)).toBeTruthy()

    // Open blossom detail -> single heading (no duplicate word), no 对/错 repeat, shows typedAnswer
    fireEvent.click(document.querySelector('[data-bank-word="w-blossom"]')!)
    expect(await screen.findByText('blosom')).toBeTruthy()
    const drawer = screen.getByTestId('word-history-drawer')
    expect(drawer.querySelectorAll('h2')).toHaveLength(1)
    expect(drawer.textContent).not.toContain('对 3 错 2')
    expect(drawer.textContent).toContain('练过 5 次')

    // Click 练错词 -> routes to /review with tricky words & repeat=2 using dedicated practice context
    expect(BANK_PRACTICE_CONTEXT).toBe('practice')
    fireEvent.click(screen.getByTestId('practice-tricky-btn'))
    await waitFor(() => expect(screen.getByTestId('review-probe').textContent).toBe('w-blossom|repeat=2'))
  })

  it('updates 今天/昨天 automatically across China midnight while StudyRecordTab stays open', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-26T23:59:50+08:00'))
      vi.spyOn(api, 'GET').mockResolvedValue({
        data: {
          month: '2026-12',
          totalDays: 2,
          days: [
            { date: '2026-12-26', level: 'normal', leavesEarned: 3 },
            { date: '2026-12-25', level: 'normal', leavesEarned: 2 },
          ],
          events: [
            { date: '2026-12-26', type: 'read', unitId: 'u1' },
            { date: '2026-12-25', type: 'read', unitId: 'u2' },
          ],
        },
        response: new Response(),
      } as never)

      render(
        <MemoryRouter>
          <StudyRecordTab index={null} />
        </MemoryRouter>,
      )

      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByText('今天 · 12月26日')).toBeTruthy()
      expect(screen.getByText('昨天 · 12月25日')).toBeTruthy()

      // Cross midnight in Asia/Shanghai (23:59:50 -> 00:00:05 next day)
      await act(async () => {
        vi.advanceTimersByTime(15_000)
        await Promise.resolve()
      })
      expect(screen.queryByText('今天 · 12月26日')).toBeNull()
      expect(screen.getByText('昨天 · 12月26日')).toBeTruthy()
      expect(screen.getByText('12月25日')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('fills sprout progress bar from 0 to nextThreshold and uses one unit in subtitle', () => {
    expect(nextStageInfo(0).progress).toBe(0)
    expect(nextStageInfo(108).progress).toBeCloseTo(108 / 300, 5)
    expect(nextStageInfo(108).remaining).toBe(192)
    expect(moodSubtitle('sprout1', 1, 'well', 108).sub).toBe('还差 192 片长出新样子')
  })

  it('album says 已达成 for stage 0 and renders an illustrated emblem when a unit has no word images', async () => {
    vi.spyOn(api, 'GET').mockResolvedValue({ data: { items: [] }, response: new Response() } as never)
    render(
      <MemoryRouter>
        <SproutAlbumSection />
      </MemoryRouter>,
    )
    expect(screen.getByText('已达成')).toBeTruthy()
    expect(screen.queryByText('0 词已达成')).toBeNull()
    await waitFor(() => {
      const svgs = document.querySelectorAll('[aria-labelledby="stickers-heading"] svg')
      expect(svgs.length).toBeGreaterThanOrEqual(2)
    })
  })
})
