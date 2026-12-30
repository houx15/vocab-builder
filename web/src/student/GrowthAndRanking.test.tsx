import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import * as content from '../lib/content'
import { api, ApiFailure } from '../lib/api'
import { flushOutbox, resetOutboxForTests, setQueueOwner, storeAttempt } from '../lib/outbox'
import { forgetStudent, useSession } from '../lib/session'
import { moodSubtitle, nextStageInfo } from '../lib/sprout'
import { BANK_PRACTICE_CONTEXT, loadBankPracticeQueue, saveBankPracticeQueue } from './bankPractice'
import { ClassRankingCard } from './ClassRankingCard'
import { SproutAlbumSection } from './CollectionPage'
import { GrowthPage } from './GrowthPage'
import { PupilHomePage } from './PupilHomePage'
import { ReviewPage } from './ReviewPage'
import { StudyRecordTab } from './StudyRecordTab'
import { WordBankTab } from './WordBankTab'

vi.mock('../lib/audio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/audio')>()),
  play: vi.fn().mockResolvedValue(undefined),
  preload: vi.fn().mockResolvedValue(undefined),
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
        phonics: [{ grapheme: 'bl', type: 'consonant' }, { grapheme: 'ossom', type: 'vowel' }],
        readingChunks: ['blos', 'som'],
        exampleSentenceId: null,
        reviewDistractors: {
          spelling: ['blosom'],
          wordOptions: [
            { text: 'sunny', zh: '晴朗的', pos: 'adj.' },
            { text: 'rainy', zh: '多雨的', pos: 'adj.' },
            { text: 'windy', zh: '多风的', pos: 'adj.' },
          ],
          meaningOptions: [
            { text: 'sunny', zh: '晴朗的', pos: 'adj.' },
            { text: 'rainy', zh: '多雨的', pos: 'adj.' },
            { text: 'windy', zh: '多风的', pos: 'adj.' },
          ],
        },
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
                nextReviewAt: '2020-01-01T00:00:00Z',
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
            nextReviewAt: '2020-01-01T00:00:00Z',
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
      const state = loadBankPracticeQueue((loc.state as { studentId: string }).studentId)
      return (
        <div data-testid="review-probe">
          {state?.words.map((w) => w.wordId).join(',')}|repeat={state?.repeat}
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
    expect(drawer.textContent).toContain('现在就可以复习')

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

describe('Review HOLD repairs 1–6 (pupil ownership, outbox sync, month race, album gate, drawer focus, resume & a11y)', () => {
  it('Repair 1: practice queue and history state are pupil-scoped; un-owned or foreign queues are dropped', async () => {
    // Legacy un-owned key is dropped immediately
    sessionStorage.setItem('vb.practice.bank', JSON.stringify({ words: [{ unitId: 'u1', wordId: 'w-blossom' }], title: '旧队列', repeat: 2 }))
    expect(loadBankPracticeQueue('stu2')).toBeNull()
    expect(sessionStorage.getItem('vb.practice.bank')).toBeNull()

    // Queue saved for stu1 is invisible to stu2
    saveBankPracticeQueue({
      studentId: 'stu1',
      sessionId: 'sess-1',
      words: [{ unitId: 'u1', wordId: 'w-blossom' }],
      title: '哥哥的错词',
      repeat: 2,
    })
    expect(loadBankPracticeQueue('stu2')).toBeNull()
    expect(loadBankPracticeQueue('stu1')?.words).toHaveLength(1)

    // Even if stu2 lands on a history entry carrying stu1's practiceWords in location.state, ReviewPage rejects it!
    useSession.setState({
      student: { id: 'stu2', displayName: '弟弟', studentNumber: '260302', userType: 'student' },
    })
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/review',
            search: '?practice=bank&return=%2Fgrowth%3Ftab%3Dbank',
            state: {
              studentId: 'stu1',
              sessionId: 'sess-1',
              practiceWords: [{ unitId: 'u1', wordId: 'w-blossom' }],
              title: '哥哥的错词',
              repeat: 2,
            },
          },
        ]}
      >
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('暂时没有要练的词')).toBeTruthy()
    expect(screen.queryByText('哥哥的错词')).toBeNull()

    // Sign-out detaches the pupil but preserves their own practice.
    forgetStudent(false)
    expect(loadBankPracticeQueue('stu1')?.sessionId).toBe('sess-1')
  })

  it('Repair 2: late outbox delivery automatically refetches WordBankTab, StudyRecordTab, and PupilHomePage', async () => {
    await resetOutboxForTests()
    setQueueOwner('stu1')
    let bankCalls = 0
    let logCalls = 0
    let homeCalls = 0

    vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/word-bank') {
        bankCalls++
        const tricky = bankCalls >= 2 ? 0 : 1
        return Promise.resolve({
          data: {
            summary: { total: 1, mastered: tricky === 0 ? 1 : 0, consolidating: 0, tricky },
            items: [
              {
                wordId: 'w-blossom',
                unitId: 'u1',
                bookId: 'b1',
                text: 'blossom',
                pos: 'n.',
                zh: '花朵',
                status: tricky === 0 ? 'mastered' : 'tricky',
                wrongCount: tricky,
                totalCount: 2,
                firstLearnedAt: '2026-12-20T09:00:00Z',
                nextReviewAt: null,
                hasLeaf: true,
              },
            ],
          },
          response: new Response(),
        }) as never
      }
      if (path === '/me/study-log') {
        logCalls++
        return Promise.resolve({
          data: { month: '2026-12', totalDays: logCalls, days: [{ date: '2026-12-26', level: 'normal', leavesEarned: logCalls }], events: [] },
          response: new Response(),
        }) as never
      }
      if (path === '/me/pupil-home') {
        homeCalls++
        return Promise.resolve({
          data: {
            home: useSession.getState().home,
            garden: useSession.getState().garden,
            tasks: { timezone: 'Asia/Shanghai', reviewCount: 0, checkedIn: [], inactive: [], weakWords: [], stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 }, tasks: [] },
            dictations: [],
          },
          response: new Response(),
        }) as never
      }
      return Promise.resolve({ data: {}, response: new Response() }) as never
    })

    vi.spyOn(api, 'POST').mockImplementation((path: string) => {
      if (path === '/me/attempts:batch') {
        return Promise.resolve({
          data: { acceptedIds: ['att-late-1'], duplicateIds: [], rejected: [], wordStates: [] },
          response: new Response(),
        }) as never
      }
      return Promise.resolve({ data: {}, response: new Response() }) as never
    })

    render(
      <MemoryRouter initialEntries={['/home']}>
        <WordBankTab index={null} />
        <StudyRecordTab index={null} />
        <PupilHomePage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByTestId('bank-tricky-count').textContent).toContain('错词 1'))
    const beforeLog = logCalls
    const beforeHome = homeCalls

    // Simulate a queued late attempt being delivered when network returns
    await storeAttempt('stu1', {
      id: 'att-late-1',
      wordId: 'w-blossom',
      unitId: 'u1',
      context: 'practice',
      activity: 'MC_listen_spelling',
      correct: true,
      hintsUsed: 0,
      answer: 'blossom',
      responseMs: 600,
      clientTs: new Date().toISOString(),
    })
    await act(async () => {
      await flushOutbox('stu1')
    })

    await waitFor(() => expect(screen.getByTestId('bank-tricky-count').textContent).toContain('错词 0'))
    await waitFor(() => expect(logCalls).toBeGreaterThan(beforeLog))
    await waitFor(() => expect(homeCalls).toBeGreaterThan(beforeHome))
    await resetOutboxForTests()
  })

  it('Repair 3: month change clears old figures at once and rapid double turn keeps the last requested month', async () => {
    let resolveNov!: (v: unknown) => void
    let resolveOct!: (v: unknown) => void
    const novP = new Promise((r) => { resolveNov = r })
    const octP = new Promise((r) => { resolveOct = r })
    let failNext = false

    vi.spyOn(api, 'GET').mockImplementation((path: string, opts?: { params?: { query?: { month?: string } } }) => {
      if (path !== '/me/study-log') return Promise.resolve({ data: {}, response: new Response() }) as never
      const m = opts?.params?.query?.month ?? ''
      if (failNext) return Promise.reject(new Error('offline'))
      if (m.endsWith('-12')) {
        return Promise.resolve({
          data: { month: m, totalDays: 30, days: Array.from({ length: 19 }, (_, k) => ({ date: `${m}-${String(k + 1).padStart(2, '0')}`, level: 'normal', leavesEarned: 1 })), events: [] },
          response: new Response(),
        }) as never
      }
      if (m.endsWith('-11')) return novP as never
      if (m.endsWith('-10')) return octP as never
      return Promise.resolve({ data: { month: m, totalDays: 30, days: [], events: [] }, response: new Response() }) as never
    })

    render(
      <MemoryRouter>
        <StudyRecordTab index={null} />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/12 月点亮/)).toBeTruthy()
    expect(document.querySelector('[role="grid"] [role="row"] [role="gridcell"]')).toBeTruthy()

    // Rapid double turn: Dec -> Nov -> Oct; old Dec figures vanish immediately
    fireEvent.click(screen.getByRole('button', { name: '上个月' }))
    expect(screen.queryByText(/点亮/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '上个月' }))

    // Oct finishes first, then stale Nov resolves later -> Oct MUST win!
    await act(async () => {
      resolveOct({
        data: { month: '2026-10', totalDays: 30, days: [{ date: '2026-10-05', level: 'normal', leavesEarned: 2 }], events: [{ date: '2026-10-05', type: 'read', unitId: 'u1' }] },
        response: new Response(),
      })
      await Promise.resolve()
    })
    expect(await screen.findByText(/10 月点亮/)).toBeTruthy()

    await act(async () => {
      resolveNov({
        data: { month: '2026-11', totalDays: 30, days: Array.from({ length: 11 }, (_, k) => ({ date: `2026-11-${String(k + 1).padStart(2, '0')}`, level: 'normal', leavesEarned: 1 })), events: [] },
        response: new Response(),
      })
      await Promise.resolve()
    })
    expect(screen.getByText(/10 月点亮/)).toBeTruthy()
    expect(screen.queryByText(/11 月点亮/)).toBeNull()

    // Turning offline to September clears October's banner and shows retry error (never "9 月点亮 1 天")
    failNext = true
    fireEvent.click(screen.getByRole('button', { name: '上个月' }))
    expect(await screen.findByText('学习记录暂时没加载出来')).toBeTruthy()
    expect(screen.queryByText(/点亮/)).toBeNull()
  })

  it('Repair 4: Album without garden data shows loading or retry error — never stage 0, 0 片, or 换一颗芽', () => {
    vi.spyOn(api, 'GET').mockResolvedValue({ data: { items: [] }, response: new Response() } as never)

    useSession.setState({ garden: null, gardenLoaded: false, gardenError: false })
    const { rerender } = render(
      <MemoryRouter>
        <SproutAlbumSection />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('sprout-album-loading')).toBeTruthy()
    expect(screen.queryByText(/0 片/)).toBeNull()
    expect(screen.queryByRole('button', { name: /换一颗芽/ })).toBeNull()
    expect(screen.queryByText(/1 \/ 6/)).toBeNull()

    // Simulate 503 on /me/garden
    useSession.setState({ garden: null, gardenLoaded: true, gardenError: true })
    rerender(
      <MemoryRouter>
        <SproutAlbumSection />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('sprout-album-error')).toBeTruthy()
    expect(screen.getByRole('button', { name: '再试一次' })).toBeTruthy()
    expect(screen.queryByText(/0 片/)).toBeNull()
    expect(screen.queryByRole('button', { name: /换一颗芽/ })).toBeNull()
  })

  it('Repair 5: Word drawer manages focus, traps Tab under veil, closes on Esc back to card, and speaker handles Enter alone', async () => {
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: '(max-width: 1023px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia

    vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/word-bank') {
        return Promise.resolve({
          data: {
            summary: { total: 1, mastered: 0, consolidating: 0, tricky: 1 },
            items: [
              {
                wordId: 'w-blossom',
                unitId: 'u1',
                bookId: 'b1',
                text: 'blossom',
                pos: 'n.',
                zh: '花朵',
                status: 'tricky',
                wrongCount: 1,
                totalCount: 2,
                firstLearnedAt: '2026-12-20T09:00:00Z',
                nextReviewAt: null,
                hasLeaf: true,
              },
            ],
          },
          response: new Response(),
        }) as never
      }
      if (path === '/me/word-bank/{wordId}/history') {
        return Promise.resolve({
          data: { totalAttempts: 2, correctCount: 1, wrongCount: 1, firstLearnedAt: '2026-12-20T09:00:00Z', nextReviewAt: null, events: [] },
          response: new Response(),
        }) as never
      }
      return Promise.resolve({ data: {}, response: new Response() }) as never
    })

    try {
      render(
        <MemoryRouter>
          <WordBankTab index={null} />
        </MemoryRouter>,
      )

      const card = (await screen.findByText('blossom')).closest('[data-bank-word="w-blossom"]') as HTMLElement
      const spk = card.querySelector('button[aria-label="听 blossom 读音"]') as HTMLButtonElement

      // Pressing Enter on the loudspeaker button must NOT bubble to open the drawer
      spk.focus()
      fireEvent.keyDown(spk, { key: 'Enter' })
      expect(screen.queryByTestId('word-history-drawer')).toBeNull()

      // Pressing Enter on the card opens the dialog and moves focus into it
      card.focus()
      fireEvent.keyDown(card, { key: 'Enter' })
      const drawer = await screen.findByRole('dialog')
      await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true))

      // Tab wraps strictly inside the dialog when overlay veil is active
      const practiceBtn = screen.getByRole('button', { name: /现在练这个词/ })
      practiceBtn.focus()
      fireEvent.keyDown(document, { key: 'Tab' })
      expect(drawer.contains(document.activeElement)).toBe(true)

      // Escape closes the drawer and returns focus cleanly to the card
      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(card))
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it('Repair 6: /collection lets 学习记录 work, arrow keys switch Growth & Ranking tabs, and mid-practice reload resumes cursor', async () => {
    vi.spyOn(api, 'GET').mockImplementation((path: string) => {
      if (path === '/me/study-log') {
        return Promise.resolve({ data: { month: '2026-12', totalDays: 0, days: [], events: [] }, response: new Response() }) as never
      }
      if (path === '/me/word-bank') {
        return Promise.resolve({ data: { summary: { total: 0, mastered: 0, consolidating: 0, tricky: 0 }, items: [] }, response: new Response() }) as never
      }
      return Promise.resolve({ data: { items: [] }, response: new Response() }) as never
    })

    // 1. Old /collection route (<GrowthPage defaultTab="album" />) lets 学习记录 work + Arrow keys switch tabs
    const { unmount } = render(
      <MemoryRouter initialEntries={['/collection']}>
        <Routes>
          <Route path="/collection" element={<GrowthPage defaultTab="album" />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('sprout-album-tab')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: '学习记录' }))
    expect(await screen.findByTestId('study-record-tab')).toBeTruthy()

    // ArrowRight moves focus & selection from 学习记录 -> 单词银行
    const recordTab = screen.getByRole('tab', { name: '学习记录' })
    recordTab.focus()
    fireEvent.keyDown(recordTab, { key: 'ArrowRight' })
    expect(await screen.findByTestId('word-bank-empty')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /单词银行/ }))
    unmount()

    // 2. Arrow keys on ClassRankingCard tabs
    const { unmount: unmountRank } = render(
      <ClassRankingCard
        unitRanking={{ rankEnabled: true, threshold: 3, visible: false, top: [], place: null, accuracy: 90, change: null }}
        unitTitle="Unit 1"
        weeklyRanking={{ rankEnabled: true, threshold: 3, visible: false, top: [], myWords: 5, myPlace: null, deltaFromLastWeek: 0 }}
        displayName="林知夏"
        sproutKind="sprout2"
      />,
    )
    const unitTab = screen.getByRole('tab', { name: '单元正确率' })
    unitTab.focus()
    fireEvent.keyDown(unitTab, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: '本周新词' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '本周新词' }))
    unmountRank()

    // 3. Reloading mid-practice resumes at cursor 1 (2 / 2) without re-asking item 1
    sessionStorage.setItem('vb.practice.bank.stu1', JSON.stringify({
      studentId: 'stu1',
      sessionId: 'sess-resume',
      words: [{ unitId: 'u1', wordId: 'w-blossom' }],
      title: '错词练习',
      repeat: 2,
      cursor: 1,
      missed: 0,
      best: 1,
      combo: 1,
      basketWordIds: [],
      phase: 'quiz',
      relearnCursor: 0,
    }))
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/review',
            search: '?practice=bank&return=%2Fgrowth%3Ftab%3Dbank',
            state: {
              studentId: 'stu1',
              sessionId: 'sess-resume',
              practiceWords: [{ unitId: 'u1', wordId: 'w-blossom' }],
              title: '错词练习',
              repeat: 2,
            },
          },
        ]}
      >
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('2 / 2')).toBeTruthy()
    expect(sessionStorage.getItem('vb.practice.bank.stu1')).toBeNull()
    expect(loadBankPracticeQueue('stu1')?.questions[0].legacyAnswered).toBe(true)
  })
})

describe('durable word bank practice', () => {
  const words = ['u1', 'u2'].map(unitId => ({ unitId, wordId: 'w-blossom' }))
  const start = (count = 2, repeat = 2) => saveBankPracticeQueue({
    studentId: 'stu1', sessionId: 'round', title: '练习', words: words.slice(0, count), repeat,
  })
  const open = (sessionId = 'round') => render(
    <MemoryRouter initialEntries={[{ pathname: '/review', search: '?practice=bank',
      state: { studentId: 'stu1', sessionId, practiceWords: words } }]}>
      <Routes>
        <Route path="/review" element={<ReviewPage />} />
        <Route path="/growth" element={<p>单词银行</p>} />
      </Routes>
    </MemoryRouter>,
  )
  it.each([false, true])('keeps a failed first image out of the exercise (relearning %s)', async (relearning) => {
    saveBankPracticeQueue({ studentId: 'stu1', sessionId: 'round', title: '练习', words: words.slice(0,1), repeat: 1,
      ...(relearning && { cursor: 1, phase: 'relearn' as const, basketWordIds: ['w-blossom'] }) })
    const pack = await content.loadPack('u1')
    pack.words[0].image = 'broken.webp'
    const source = vi.spyOn(content, 'loadPack').mockResolvedValue(pack)
    const images = vi.spyOn(content, 'preloadImages').mockImplementation(async urls => {
      if (urls.some(url => url.endsWith('broken.webp'))) throw new Error('missing')
    })
    try {
      open()
      expect(await screen.findByText('加载失败')).toBeTruthy()
      expect(screen.getByRole('button', { name: '再试一次' })).toBeTruthy()
      expect(screen.queryByTestId('mc')).toBeNull()
      expect(loadBankPracticeQueue('stu1')?.questions).toHaveLength(1)
    } finally { source.mockRestore(); images.mockRestore() }
  })
  const answer = async () => {
    await screen.findByTestId('mc')
    fireEvent.click(document.querySelector('[data-option][data-qa-next]')!)
  }
  it('keeps original questions while a pack waits and retries only unanswered work', async () => {
    start()
    const first = open()
    await answer()
    first.unmount()
    const original = content.loadPack
    const pack = vi.spyOn(content, 'loadPack').mockImplementation(async id => {
      if (id === 'u1') throw new ApiFailure(503, undefined)
      return original(id)
    })
    const second = open()
    expect(await screen.findByText('2 / 4')).toBeTruthy()
    expect(screen.getByTestId('mc').dataset.mc).toBe('meaning_word')
    await answer()
    second.unmount()
    const third = open()
    expect(await screen.findByText('3 / 4')).toBeTruthy()
    expect(screen.getByTestId('mc').dataset.mc).toBe('word_meaning')
    await answer()
    third.unmount()
    open()
    const retry = await screen.findByText('重试')
    expect(screen.queryByTestId('mc')).toBeNull()
    expect(screen.queryByText('这组词练完啦！')).toBeNull()
    pack.mockRestore()
    fireEvent.click(retry)
    expect(await screen.findByText('4 / 4')).toBeTruthy()
    expect(screen.getByTestId('mc').dataset.mc).toBe('meaning_word')
  })
  it('commits a choice before feedback and never resurrects completed or replaced history', async () => {
    start(1, 1)
    const first = open()
    await answer()
    first.unmount()
    sessionStorage.clear()
    const second = open()
    expect(await screen.findByText(/答对 1 \/ 1/)).toBeTruthy()
    second.unmount()
    open('old')
    expect(await screen.findByText('单词银行')).toBeTruthy()
    expect(loadBankPracticeQueue('stu1')?.sessionId).toBe('round')
  })
  it('distinguishes withdrawal from temporary failure', async () => {
    start()
    vi.spyOn(content, 'loadPack').mockRejectedValueOnce(new ApiFailure(403, undefined))
    open()
    expect(await screen.findByText(/已取消授权/)).toBeTruthy()
    expect(screen.getByText('1 / 2')).toBeTruthy()
    expect(screen.getByTestId('mc').dataset.mc).toBe('meaning_word')
  })
  it('expires abandoned work after a week even when another pupil opens the bank', () => {
    start()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 86400000)
    loadBankPracticeQueue('stu2')
    expect(loadBankPracticeQueue('stu1')).toBeNull()
  })
})

it('keeps a missed word through feedback and records a relearn stage only once across reloads', async () => {
  const record = vi.fn()
  useSession.setState({ record, config: { ...initial.config, relearnStages: ['S5'] } })
  saveBankPracticeQueue({ studentId: 'stu1', sessionId: 'missed', title: '练习',
    words: [{ unitId: 'u1', wordId: 'w-blossom' }], repeat: 1 })
  const open = () => render(<MemoryRouter initialEntries={['/review?practice=bank']}><ReviewPage /></MemoryRouter>)
  const first = open()
  await screen.findByTestId('mc')
  fireEvent.click(document.querySelector('[data-option="blosom"]')!)
  first.unmount()
  const second = open()
  fireEvent.click(await screen.findByText(/开始 →/))
  async function spell() {
    await screen.findByText(/再学一次：/)
    for (const key of [...'blossom', 'Enter']) fireEvent.keyDown(window, { key })
    await screen.findByText(/一次就拼对了/)
  }
  await spell()
  expect(record).toHaveBeenCalledTimes(2)
  second.unmount()
  const third = open()
  await spell()
  expect(record).toHaveBeenCalledTimes(2)
  fireEvent.click(document.querySelector('[data-qa-next]')!)
  third.unmount()
  open()
  expect(await screen.findByText(/答对 0 \/ 1/)).toBeTruthy()
})
