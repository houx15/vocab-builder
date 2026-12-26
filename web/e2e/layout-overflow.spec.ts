import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Layout containment & overflow regression suite across 18 books (一年级上册..九年级下册),
 * 12 units per book, and 8 classes with long names at 1440, 1280, 1024, and 390 px.
 *
 * Self-contained via route interception so it verifies real browser layout (`scrollWidth`,
 * card containment, keyboard/mouse reachability of all 18 books) without touching any live DB.
 */

const WIDTHS = [
  { width: 1440, height: 900, tag: '1440' },
  { width: 1280, height: 800, tag: '1280' },
  { width: 1024, height: 768, tag: '1024' },
  { width: 390, height: 844, tag: '390' },
] as const

const SHOT_DIR = process.env.ASSIGN_SHOT_DIR || ''

const GRADES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const
const TERMS = [
  { suffix: 'a', label: '上册' },
  { suffix: 'b', label: '下册' },
] as const

const BOOKS = GRADES.flatMap((g, gi) =>
  TERMS.map((t) => ({
    id: `b-${gi + 1}${t.suffix}`,
    name: `${g}年级${t.label}`,
    grade: gi + 1,
    term: t.label,
  })),
)

const UNIT_TITLES = [
  'Unit 1 On the Farm in Autumn',
  'Unit 2 My Morning Routine',
  'Unit 3 Sunny Days & Weather',
  'Unit 4 Helping at Home',
  'Unit 5 Animals in the Forest',
  'Unit 6 Seasons and Clothes',
  'Unit 7 Around Our Neighbourhood',
  'Unit 8 Delicious Healthy Food',
  'Unit 9 Weekend Travel Plans',
  'Unit 10 Hobbies and Sports',
  'Unit 11 Stories Before Bedtime',
  'Unit 12 Around the World Together',
]

const CATALOG_BOOKS = BOOKS.map((b) => ({
  id: b.id,
  name: b.name,
  units: UNIT_TITLES.map((title, idx) => ({
    id: `${b.id}-u${idx + 1}`,
    title,
    order: idx + 1,
    wordCount: 12 + (idx % 4),
  })),
}))

const LONG_GROUPS = [
  { id: 'g-demo3', name: '三年级演示班', createdAt: '2026-09-01T08:00:00Z', bookId: 'b-3a' },
  { id: 'g-3b', name: '三年级上学期英语启蒙演示班二班', createdAt: '2026-09-02T08:00:00Z', bookId: 'b-3b' },
  { id: 'g-4a', name: '四年级秋季自然拼读提高班A组', createdAt: '2026-09-03T08:00:00Z', bookId: 'b-4a' },
  { id: 'g-5a', name: '五年级周末核心词汇精讲强化班', createdAt: '2026-09-04T08:00:00Z', bookId: 'b-5a' },
  { id: 'g-6b', name: '六年级毕业衔接语法词汇冲刺班', createdAt: '2026-09-05T08:00:00Z', bookId: 'b-6b' },
  { id: 'g-7a', name: '七年级初一新生英语预备同步班', createdAt: '2026-09-06T08:00:00Z', bookId: 'b-7a' },
  { id: 'g-8a', name: '八年级阅读与听写专项提升实验班', createdAt: '2026-09-07T08:00:00Z', bookId: 'b-8a' },
  { id: 'g-9b', name: '九年级中考高频词总复习冲刺特训班', createdAt: '2026-09-08T08:00:00Z', bookId: 'b-9b' },
]

const STUDENTS = [
  {
    id: 's1',
    studentNumber: '20260301',
    displayName: '林小禾',
    textbookId: 'tb1',
    groupIds: ['g-demo3'],
    books: [
      { bookId: 'b-3a', bookName: '三年级上册', grantedAt: '2026-09-01T08:00:00Z', source: 'teacher', undoable: false, wordCounts: { total: 160, notStarted: 120, learning: 10, mastered: 24, dormant: 0, graduated: 6 } },
    ],
    currentBookId: 'b-3a',
    lastActiveAt: '2026-12-25T10:00:00Z',
    createdAt: '2026-09-01T08:00:00Z',
    leaves: 30,
  },
  {
    id: 's2',
    studentNumber: '20260302',
    displayName: '周雨桐',
    textbookId: 'tb1',
    groupIds: ['g-demo3'],
    books: [
      { bookId: 'b-3a', bookName: '三年级上册', grantedAt: '2026-09-01T08:00:00Z', source: 'teacher', undoable: false, wordCounts: { total: 160, notStarted: 140, learning: 8, mastered: 12, dormant: 0, graduated: 0 } },
    ],
    currentBookId: 'b-3a',
    lastActiveAt: '2026-12-24T10:00:00Z',
    createdAt: '2026-09-01T08:00:00Z',
    leaves: 12,
  },
  {
    id: 's3',
    studentNumber: '20260303',
    displayName: '陈明轩',
    textbookId: 'tb1',
    groupIds: ['g-demo3', 'g-3b'],
    books: [
      { bookId: 'b-3a', bookName: '三年级上册', grantedAt: '2026-09-01T08:00:00Z', source: 'teacher', undoable: false, wordCounts: { total: 160, notStarted: 150, learning: 5, mastered: 5, dormant: 0, graduated: 0 } },
      { bookId: 'b-3b', bookName: '三年级下册', grantedAt: '2026-09-02T08:00:00Z', source: 'teacher', undoable: true, wordCounts: { total: 160, notStarted: 160, learning: 0, mastered: 0, dormant: 0, graduated: 0 } },
    ],
    currentBookId: 'b-3a',
    lastActiveAt: '2026-12-20T10:00:00Z',
    createdAt: '2026-09-01T08:00:00Z',
    leaves: 5,
  },
  {
    id: 's4',
    studentNumber: '20260401',
    displayName: '张思远',
    textbookId: 'tb1',
    groupIds: ['g-4a'],
    books: [
      { bookId: 'b-4a', bookName: '四年级上册', grantedAt: '2026-09-03T08:00:00Z', source: 'teacher', undoable: false, wordCounts: { total: 160, notStarted: 130, learning: 10, mastered: 20, dormant: 0, graduated: 0 } },
    ],
    currentBookId: 'b-4a',
    lastActiveAt: '2026-12-25T09:00:00Z',
    createdAt: '2026-09-03T08:00:00Z',
    leaves: 20,
  },
  {
    id: 's5',
    studentNumber: '20260901',
    displayName: '王子涵',
    textbookId: 'tb1',
    groupIds: ['g-9b'],
    books: [
      { bookId: 'b-9b', bookName: '九年级下册', grantedAt: '2026-09-08T08:00:00Z', source: 'teacher', undoable: false, wordCounts: { total: 160, notStarted: 100, learning: 20, mastered: 40, dormant: 0, graduated: 0 } },
    ],
    currentBookId: 'b-9b',
    lastActiveAt: '2026-12-25T11:00:00Z',
    createdAt: '2026-09-08T08:00:00Z',
    leaves: 40,
  },
]

function makePack(unitId: string) {
  const foundBook = CATALOG_BOOKS.find((b) => b.units.some((u) => u.id === unitId)) ?? CATALOG_BOOKS[4]
  const foundUnit = foundBook.units.find((u) => u.id === unitId) ?? foundBook.units[0]
  const wordTexts = ['apple', 'sheep', 'garden', 'morning', 'forest', 'sunny', 'river', 'school', 'family', 'autumn', 'window', 'planet']
  const wordZhs = ['苹果', '绵羊', '花园', '早晨', '森林', '晴朗的', '河流', '学校', '家庭', '秋天', '窗户', '行星']
  const wordIds = wordTexts.map((_, i) => `${foundUnit.id}-w${i + 1}`)
  return {
    schemaVersion: '1.0',
    packVersion: '1',
    textbook: { id: 'tb1', name: '同步教材' },
    book: { id: foundBook.id, name: foundBook.name },
    unit: { id: foundUnit.id, title: foundUnit.title, order: foundUnit.order, sticker: null },
    words: wordTexts.map((text, i) => ({
      id: wordIds[i],
      text,
      zh: wordZhs[i],
      pos: 'n.',
      ipa: '/ˈæp.əl/',
      audio: 'audio/dummy.mp3',
      image: null,
      imageless: true,
      isException: false,
      defaultBlankOrder: [0],
      reviewDistractors: {
        spelling: ['aple', 'appel', 'epple'],
        meaningWordIds: [wordIds[(i + 1) % 12], wordIds[(i + 2) % 12], wordIds[(i + 3) % 12]],
      },
      phonics: [
        { grapheme: text.slice(0, 1), phoneme: '/æ/', type: 'short_vowel' },
        { grapheme: text.slice(1), phoneme: '/p/', type: 'consonant' },
      ],
    })),
    texts: [
      {
        id: `${foundUnit.id}-t1`,
        title: foundUnit.title,
        kind: 'dialogue',
        sentences: [
          { id: `${foundUnit.id}-s1`, speaker: 'Amy', text: 'Look at the sheep in the sunny garden!', zh: '看阳光花园里的绵羊！', audio: 'audio/dummy.mp3' },
          { id: `${foundUnit.id}-s2`, speaker: 'Sam', text: 'Good morning, let us walk to the river.', zh: '早上好，我们一起走到河边吧。', audio: 'audio/dummy.mp3' },
        ],
      },
    ],
  }
}

const MULTI_UNIT_TASK = {
  id: 'task-12u',
  groupId: 'g-3b',
  groupName: '三年级上学期英语启蒙演示班二班',
  assignedAt: '2026-12-20T08:00:00+08:00',
  dueAt: '2026-12-28T00:00:00+08:00',
  cancelledAt: null,
  rankEnabled: true,
  rankThreshold: 3,
  pace: 'normal',
  shuffle: false,
  note: '',
  total: 3,
  done: 1,
  behind: ['s2', 's3'],
  pendingMark: [],
  mistakes: [
    { unitId: 'b-3a-u1', wordId: 'b-3a-u1-w2', word: 'sheep', meaning: '绵羊', studentIds: ['s2', 's3'], spellings: ['shep', 'ship'] },
  ],
  stats: { words: [], wrongWords: [], accuracy: 86, responseMs: 320_000, leaves: 12 },
  recipients: [
    {
      studentId: 's1',
      nickname: '林小禾',
      assignedAt: '2026-12-20T08:00:00+08:00',
      note: '',
      stats: { words: [], wrongWords: [], accuracy: 96, responseMs: 120_000, leaves: 12 },
      items: CATALOG_BOOKS[4].units.flatMap((u) => [
        { unitId: u.id, module: 'read', done: 1, total: 1, completedAt: '2026-12-22T09:00:00+08:00', dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
        { unitId: u.id, module: 'learn', done: 12, total: 12, completedAt: '2026-12-22T09:30:00+08:00', dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: 96, responseMs: 120_000, leaves: 12 } },
      ]),
    },
    {
      studentId: 's2',
      nickname: '周雨桐',
      assignedAt: '2026-12-20T08:00:00+08:00',
      note: '',
      stats: { words: [], wrongWords: [{ unitId: 'b-3a-u1', wordId: 'b-3a-u1-w2', word: 'sheep', meaning: '绵羊' }], accuracy: 78, responseMs: 200_000, leaves: 6 },
      items: CATALOG_BOOKS[4].units.flatMap((u) => [
        { unitId: u.id, module: 'read', done: 0, total: 1, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: null, responseMs: null, leaves: 0 } },
        { unitId: u.id, module: 'learn', done: 6, total: 12, completedAt: null, dictationIds: [], pendingMark: [], marked: false, stats: { words: [], wrongWords: [], accuracy: 78, responseMs: 200_000, leaves: 6 } },
      ]),
    },
  ],
}

async function setupTeacherMocks(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname.replace(/^\/api\/v1/, '')
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'X-Auth-User': 'teacher:t1' },
        body: JSON.stringify(body),
      })

    if (p === '/auth/me') {
      return json({ user: { id: 't1', userType: 'teacher', username: 'zhou.ming', displayName: '周老师' } })
    }
    if (p === '/content/units') {
      return json({ textbook: { id: 'tb1', name: '同步教材' }, books: CATALOG_BOOKS })
    }
    const manMatch = /^\/content\/units\/([^/]+)\/manifest$/.exec(p)
    if (manMatch) {
      return json({ unitId: manMatch[1], packUrl: `/content/packs/${manMatch[1]}.json`, version: '1' })
    }
    if (p === '/groups') {
      return json({ items: LONG_GROUPS.map(({ bookId: _b, ...g }) => ({
        ...g,
        memberCount: STUDENTS.filter((s) => s.groupIds.includes(g.id)).length,
      })) })
    }
    if (p === '/students') {
      const gid = url.searchParams.get('groupId')
      const items = gid ? STUDENTS.filter((s) => s.groupIds.includes(gid)) : STUDENTS
      return json({ items })
    }
    if (p === '/book-access') {
      return json({
        students: STUDENTS.map((s) => ({ studentId: s.id, bookIds: s.books.map((b) => b.bookId) })),
      })
    }
    if (p === '/book-tests') {
      return json({ items: [] })
    }
    if (p === '/tasks') {
      return json({
        rankThreshold: 3,
        timezone: 'Asia/Shanghai',
        pendingMark: 1,
        checkedIn: ['s1'],
        inactive: [{ studentId: 's3', missedDays: 5, neverStarted: false }],
        weakWords: [{ unitId: 'b-3a-u1', wordId: 'b-3a-u1-w2', word: 'sheep', meaning: '绵羊', errors: 4, attempts: 8 }],
        tasks: [
          {
            id: 'task-12u',
            groupId: 'g-3b',
            groupName: '三年级上学期英语启蒙演示班二班',
            assignedAt: '2026-12-20T08:00:00+08:00',
            dueAt: '2026-12-28T00:00:00+08:00',
            cancelledAt: null,
            rankEnabled: true,
            units: CATALOG_BOOKS[4].units.map((u) => ({ unitId: u.id, modules: ['read', 'learn'] })),
            total: 3,
            done: 1,
            onTime: 1,
            inProgress: 1,
            notStarted: 1,
            accuracy: 86,
            pendingMark: 0,
            attention: [{ studentId: 's2', nickname: '周雨桐', notStarted: false, errors: 2, wrongWordCount: 1, pendingMark: 0 }],
          },
          {
            id: 'task-demo3',
            groupId: 'g-demo3',
            groupName: '三年级演示班',
            assignedAt: '2026-12-24T08:00:00+08:00',
            dueAt: '2026-12-31T00:00:00+08:00',
            cancelledAt: null,
            rankEnabled: true,
            units: [{ unitId: 'b-3a-u1', modules: ['read', 'learn', 'dictate'] }],
            total: 3,
            done: 1,
            onTime: 1,
            inProgress: 1,
            notStarted: 1,
            accuracy: 92,
            pendingMark: 1,
            attention: [{ studentId: 's3', nickname: '陈明轩', notStarted: false, errors: 0, wrongWordCount: 0, pendingMark: 1 }],
          },
        ],
      })
    }
    if (p === '/tasks/task-12u') {
      return json(MULTI_UNIT_TASK)
    }
    if (/^\/tasks\/task-12u\/units\/[^/]+\/words$/.test(p)) {
      return json({
        unitId: 'b-3a-u1',
        words: Array.from({ length: 12 }, (_, i) => ({
          wordId: `b-3a-u1-w${i + 1}`,
          text: ['apple', 'sheep', 'garden', 'morning', 'forest', 'sunny', 'river', 'school', 'family', 'autumn', 'window', 'planet'][i],
          masteredCount: 1,
        })),
        rows: [
          { studentId: 's1', displayName: '林小禾', cells: Array(12).fill('mastered') },
          { studentId: 's2', displayName: '周雨桐', cells: Array(12).fill('learning') },
        ],
      })
    }
    if (p === '/dictations/queue') {
      return json({ items: [] })
    }
    return json({})
  })

  await page.route('**/content/packs/*.json', async (route) => {
    const m = /\/content\/packs\/([^/]+)\.json/.exec(route.request().url())
    const pack = makePack(m?.[1] ?? 'b-3a-u1')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pack) })
  })
}

async function setupPupilMocks(page: Page) {
  const all18StudentBooks = BOOKS.map((b) => ({
    bookId: b.id,
    bookName: b.name,
    grantedAt: '2026-09-01T08:00:00Z',
    source: 'teacher',
    undoable: false,
    wordCounts: { total: 160, notStarted: 120, learning: 10, mastered: 24, dormant: 0, graduated: 6 },
  }))

  const homeData = {
    student: {
      id: 'p1',
      studentNumber: '20260301',
      displayName: '林小禾',
      textbookId: 'tb1',
      currentBookId: 'b-3a',
      mascot: 'peach',
    },
    currentBookId: 'b-3a',
    books: all18StudentBooks,
    units: CATALOG_BOOKS[4].units.map((u, idx) => ({
      unitId: u.id,
      unitTitle: u.title,
      status: idx === 0 ? 'completed' : idx === 1 ? 'in_progress' : 'not_started',
      wordCounts: { total: u.wordCount, notStarted: idx === 0 ? 0 : u.wordCount - 3, learning: idx === 1 ? 3 : 0, mastered: idx === 0 ? u.wordCount : 0, dormant: 0, graduated: 0 },
      position: idx === 0 ? { readCompleted: true } : {},
    })),
    review: { dueCount: 4, remainingCount: 4 },
    relearnCount: 0,
    bookTests: [],
    learningConfig: {
      groupSize: 5,
      blankRounds: 2,
      personalBlankThreshold: 0.3,
      personalBlankMinAttempts: 5,
      assembleExtraBlocks: 1,
      relearnStages: ['S2', 'S3', 'S5'],
      attemptsFlushCount: 20,
      attemptsBatchMax: 50,
      errorStats: { byGrapheme: [], byBlockType: [] },
    },
  }

  const gardenData = {
    sproutKind: 'sprout2',
    leaves: 142,
    days: 12,
    streak: 5,
    missedDays: 0,
    lastLearnedAt: '2026-12-26T08:00:00Z',
    needsWater: false,
    wilting: false,
  }

  const bankItems = BOOKS.flatMap((b, bi) =>
    CATALOG_BOOKS[bi].units.slice(0, bi === 4 ? 12 : 2).map((u, ui) => ({
      wordId: `${u.id}-w1`,
      unitId: u.id,
      bookId: b.id,
      text: ['apple', 'sheep', 'garden', 'morning', 'forest', 'sunny', 'river', 'school', 'family', 'autumn', 'window', 'planet'][ui % 12],
      zh: ['苹果', '绵羊', '花园', '早晨', '森林', '晴朗的', '河流', '学校', '家庭', '秋天', '窗户', '行星'][ui % 12],
      pos: 'n.',
      status: ui === 0 && bi === 4 ? 'tricky' : ui % 2 === 0 ? 'consolidating' : 'mastered',
      wrongCount: ui === 0 && bi === 4 ? 2 : 0,
      firstLearnedAt: '2026-12-20T08:00:00Z',
      nextReviewAt: '2026-12-28T00:00:00Z',
    })),
  )

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname.replace(/^\/api\/v1/, '')
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'X-Auth-User': 'student:p1' },
        body: JSON.stringify(body),
      })

    if (p === '/auth/me') {
      return json({ user: { id: 'p1', userType: 'student', studentNumber: '20260301', displayName: '林小禾' } })
    }
    if (p === '/content/units') {
      return json({ textbook: { id: 'tb1', name: '同步教材' }, books: CATALOG_BOOKS })
    }
    const manMatch = /^\/content\/units\/([^/]+)\/manifest$/.exec(p)
    if (manMatch) {
      return json({ unitId: manMatch[1], packUrl: `/content/packs/${manMatch[1]}.json`, version: '1' })
    }
    if (p === '/me/home') return json(homeData)
    if (p === '/me/garden') return json(gardenData)
    if (p === '/me/pupil-home') {
      return json({
        home: homeData,
        garden: gardenData,
        tasks: { timezone: 'Asia/Shanghai', reviewCount: 4, tasks: [] },
        dictations: { items: [] },
        ranking: null,
        weeklyRanking: null,
      })
    }
    if (p === '/me/tasks') return json({ timezone: 'Asia/Shanghai', reviewCount: 4, tasks: [] })
    if (p === '/me/dictations') return json({ items: [] })
    if (p === '/me/word-bank') {
      return json({
        summary: {
          total: bankItems.length,
          tricky: bankItems.filter((w) => w.status === 'tricky').length,
          consolidating: bankItems.filter((w) => w.status === 'consolidating').length,
          mastered: bankItems.filter((w) => w.status === 'mastered').length,
        },
        items: bankItems,
      })
    }
    if (p === '/me/current-book') return json({ ok: true })
    if (p === '/me/calendar') return json({ month: '2026-12', days: [], summary: { days: 12, streak: 5, leaves: 142 } })
    return json({})
  })

  await page.route('**/content/packs/*.json', async (route) => {
    const m = /\/content\/packs\/([^/]+)\.json/.exec(route.request().url())
    const pack = makePack(m?.[1] ?? 'b-3a-u1')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pack) })
  })
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }))
  expect(
    metrics.scrollWidth,
    `${label}: horizontal overflow detected (scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth)
}

async function maybeShot(page: Page, name: string) {
  if (!SHOT_DIR) return
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: true })
}

test.describe('18-book / 12-unit / 8-long-class layout overflow & containment', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      document.cookie = 'vb_csrf=test-csrf; Path=/; SameSite=Lax'
      localStorage.clear()
      sessionStorage.clear()
    })
  })

  for (const vp of WIDTHS) {
    test(`teacher pages stay within viewport at ${vp.tag}px`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setupTeacherMocks(page)

      // 1. 布置任务 (AssignPage — unit mode)
      await page.goto('/teacher/assign', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: '布置任务' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '选择单元' })).toBeVisible()
      // 三年级演示班 uses 三年级上册, so it must open on 三年级上册 (not 一年级上册!)
      await expect(page.getByRole('button', { name: '三年级上册', pressed: true })).toBeVisible()
      await expect(page.getByRole('radio', { name: /三年级演示班.*3 人/ })).toBeChecked()
      await expect(page.getByRole('button', { name: /发布给三年级演示班（3 人）|发布任务/ }).first()).toBeEnabled()
      await assertNoHorizontalOverflow(page, `assign-unit@${vp.tag}`)

      // Expand the 18-book picker and assert it STILL stays strictly inside Step 2's card!
      await page.getByRole('button', { name: /全部 18 册/ }).click()
      await expect(page.getByRole('radiogroup', { name: '选择年级' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `assign-unit-expanded@${vp.tag}`)

      // Step 2 card must strictly contain its own children (book picker must not bleed out)
      const step2Overflow = await page.evaluate(() => {
        const h2 = document.getElementById('step-units')
        const card = h2?.closest('section')
        if (!card) return null
        const cr = card.getBoundingClientRect()
        let maxRight = cr.right
        for (const el of card.querySelectorAll<HTMLElement>('button, [role="tablist"], [role="radiogroup"]')) {
          const r = el.getBoundingClientRect()
          if (r.width > 0 && r.height > 0) maxRight = Math.max(maxRight, r.right)
        }
        return {
          cardScrollWidth: card.scrollWidth,
          cardClientWidth: card.clientWidth,
          cardRight: Math.round(cr.right),
          maxChildRight: Math.round(maxRight),
        }
      })
      expect(step2Overflow, `step2 card missing@${vp.tag}`).not.toBeNull()
      expect(
        step2Overflow!.maxChildRight,
        `assign step-2 book picker overflows card at ${vp.tag}px: maxChildRight=${step2Overflow!.maxChildRight} > cardRight=${step2Overflow!.cardRight}`,
      ).toBeLessThanOrEqual(step2Overflow!.cardRight + 2)
      await maybeShot(page, `assign-${vp.tag}`)

      // Verify all 18 books are reachable via grade -> term (e.g. 九年级 -> 九年级下册)
      await page.getByRole('radio', { name: '九年级', exact: true }).click()
      await page.getByRole('button', { name: '九年级下册', exact: true }).click()
      await expect(page.getByText('九年级下册').first()).toBeVisible()
      await expect(page.getByRole('button', { name: /全部 18 册/ })).toBeFocused()
      await assertNoHorizontalOverflow(page, `assign-unit-g9b@${vp.tag}`)

      // Also verify 按词听写 & 整册毕业测试 tabs on AssignPage
      await page.getByRole('tab', { name: '按词听写' }).click()
      await expect(page.getByText('按每人已学词数抽词听写')).toBeVisible()
      await assertNoHorizontalOverflow(page, `assign-dictation@${vp.tag}`)

      await page.getByRole('tab', { name: '整册毕业测试' }).click()
      await expect(page.getByText('新建整册毕业测试')).toBeVisible()
      await assertNoHorizontalOverflow(page, `assign-booktest@${vp.tag}`)

      // 2. 学情 (OverviewPage with 8 long class names)
      await page.goto('/teacher/data', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: '学情' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `overview@${vp.tag}`)
      await maybeShot(page, `overview-${vp.tag}`)

      // 3. 任务详情 (TaskDetailPage with 12 units)
      await page.goto('/teacher/tasks/task-12u', { waitUntil: 'networkidle' })
      await expect(page.getByText(/等 12 单元/)).toBeVisible()
      await assertNoHorizontalOverflow(page, `task-detail-students@${vp.tag}`)
      await page.getByRole('tab', { name: '按单词' }).click()
      await expect(page.getByText('已掌握').first()).toBeVisible()
      await assertNoHorizontalOverflow(page, `task-detail-words@${vp.tag}`)
      await maybeShot(page, `task-detail-${vp.tag}`)

      // 4. 教材 (ContentPage with 18 books & 12 units)
      await page.goto('/teacher/content', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: '教材' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `content@${vp.tag}`)
      await maybeShot(page, `content-${vp.tag}`)

      // 5. 学生 (StudentsPage with 8 long class names & 18 books)
      await page.goto('/teacher/students', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: '学生' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `students@${vp.tag}`)
      await maybeShot(page, `students-${vp.tag}`)
    })

    test(`pupil pages stay within viewport at ${vp.tag}px`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setupPupilMocks(page)

      // 1. 自学 (SelfStudyPage with 18 books & 12 units)
      await page.goto('/books', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: '自学' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `self-study@${vp.tag}`)
      await maybeShot(page, `self-study-${vp.tag}`)

      // 2. 单词银行 (WordBankTab with 18 books & 12 units)
      await page.goto('/growth?tab=bank', { waitUntil: 'networkidle' })
      await expect(page.getByTestId('word-bank-tab')).toBeVisible()
      await assertNoHorizontalOverflow(page, `word-bank@${vp.tag}`)
      await maybeShot(page, `word-bank-${vp.tag}`)
    })
  }
})
