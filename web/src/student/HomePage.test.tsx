import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { api } from '../lib/api'
import * as content from '../lib/content'
import { writeProgress, type Sheet } from '../dictation/practice'
import * as preview from '../preview/content'
import { useSession } from '../lib/session'
import { HomePage, StartPage } from './pages'

vi.mock('../lib/audio', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/audio')>(), sfx: vi.fn(), unlockAudio: vi.fn(),
}))
vi.mock('../lib/prefetch', () => ({ prefetchReview: vi.fn() }))
vi.mock('../lib/content', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/content')>(),
  loadIndex: async () => ({ units: [] }),
}))
const initial = useSession.getState()
beforeEach(() => {
  useSession.setState({
    student: { id: 'child', displayName: '小禾', userType: 'student' },
    loadHome: async () => null,
    loadGarden: async () => null,
    gardenLoaded: true,
    garden: { leaves: 0, days: 0, streak: 0, stage: 0, drooping: false, lastDay: null, sproutKind: null, companion: 'peach', mood: 'well' },
    home: { units: [], books: [], assignments: [], review: { remainingCount: 0 } } as unknown as NonNullable<typeof initial.home>,
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  useSession.setState(initial)
})

it('choosing a sprout seed opens the intended page without a second start screen', async () => {
  vi.spyOn(api, 'PUT').mockResolvedValue({ response: new Response() })
  render(<MemoryRouter initialEntries={['/start?next=%2Fcollection']}><Routes>
    <Route path="/start" element={<StartPage />} />
    <Route path="/collection" element={<p>到了收集册</p>} />
  </Routes></MemoryRouter>)
  fireEvent.click(screen.getByRole('radio', { name: /小陶盆芽/ }))
  fireEvent.click(screen.getByRole('button', { name: /种下小陶盆芽/ }))
  expect(await screen.findByText('到了收集册')).toBeTruthy()
})

it('keeps optional dictation out of the teacher’s empty assignment list', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { items: [] }, response: new Response() })
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  const section = screen.getByRole('region', { name: '老师布置的' })
  expect(within(section).queryByRole('link')).toBeNull()
  expect(await within(section).findByText('老师还没有布置作业。')).toBeTruthy()
  expect(screen.getByRole('link', { name: /自己练听写/ }).textContent).toContain('不交给老师')
})

it('distinguishes unavailable homework from an empty list and recovers on retry', async () => {
  const get = vi.spyOn(api, 'GET').mockRejectedValueOnce(new Error('offline'))
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  const section = screen.getByRole('region', { name: '老师布置的' })
  const err = await within(section).findByRole('alert')
  expect(err.textContent).toContain('听写')
  expect(section.textContent).not.toContain('还没有布置')
  get.mockResolvedValue({ data: { items: [] }, response: new Response() })
  fireEvent.click(within(err).getByRole('button', { name: '重试' }))
  expect(await within(section).findByText('老师还没有布置作业。')).toBeTruthy()
})

const sheet: Sheet = {
  id: 'paper', title: '听写作业', pace: 'normal',
  words: [{ wordId: 'w1', unitId: 'u1', text: 'word', zh: '单词', pos: 'n.' }],
}
const exam = { id: 'exam', bookId: 'b1', bookName: '第一册', wordCount: 8, position: 0, createdAt: '', status: 'not_started' as const }
const hero = () => within(screen.getByRole('region', { name: /小禾/ }))

it.each([
  ['photos', 3, 0, '拍照交作业', '/dictation/paper'],
  ['listen', 0, 2, '继续听写', '/dictation/paper'],
  ['start', 3, 0, '先复习一下', '/review'],
  ['start', 0, 2, '再学一次', '/review'],
  ['start', 0, 0, '去做听写', '/dictation/paper'],
] as const)('prioritizes %s, %i reviews, %i relearn items before tests', async (stage, remainingCount, relearnCount, name, path) => {
  const home = useSession.getState().home!
  useSession.setState({ home: { ...home, relearnCount, review: { ...home.review, remainingCount }, bookTests: [exam] } })
  writeProgress('child', sheet, { stage, pos: stage === 'photos' ? 1 : 0, pace: sheet.pace })
  const assignment = {
    ...sheet, studentId: 'child', studentNumber: '123', displayName: '小禾', createdAt: '',
    status: 'assigned' as const, photoCount: 0, verdicts: [], comment: '',
  }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { items: [assignment] }, response: new Response() })
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  await screen.findByText('听写作业')
  expect(hero().getByRole('link', { name }).getAttribute('href')).toBe(path)
  expect(screen.queryByRole('link', { name: '开始复习' }) !== null).toBe(remainingCount + relearnCount > 0)
})

it('suggests resuming an open test before starting a new one', async () => {
  const home = useSession.getState().home!
  useSession.setState({ home: { ...home, bookTests: [exam, { ...exam, id: 'ongoing', status: 'in_progress', position: 1 }] } })
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { items: [] }, response: new Response() })
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  expect((await hero().findByRole('link', { name: '继续测试' })).getAttribute('href')).toBe('/test/ongoing')
})

function setupPreview(status: 'not_started' | 'in_progress') {
  const book = { id: 'pep-test-g3a', name: '三年级' }
  const unit = { id: book.id + '-u2', title: 'Unit 2', order: 2, sticker: null }
  const wordCounts = { total: 1, notStarted: 1, mastered: 0, learning: 0, dormant: 0, graduated: 0 }
  useSession.setState({ home: {
    ...useSession.getState().home!, currentBookId: book.id,
    books: [{ bookId: book.id, bookName: book.name, grantedAt: '', wordCounts }],
    units: [{ unitId: unit.id, unitTitle: unit.title, status, timeSpentMs: 0, wordCounts }],
  } })
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { items: [] }, response: new Response() })
  vi.spyOn(content, 'loadIndex').mockResolvedValue({
    schemaVersion: '1.0', textbook: book, units: [{ unit, book, pack: '', wordCount: 1 }],
  })
  vi.spyOn(content, 'loadPack').mockRejectedValue(new Error('offline'))
  const reader = vi.spyOn(preview, 'loadPreview').mockResolvedValue({
    base: '', version: 'v1', book: {
      schemaVersion: 1, coordinateSystem: 'normalized-top-left-xywh', book: { title: book.name }, pages: {},
      units: [{ id: 'u2', title: unit.title, words: [], sections: [{ id: 's1', title: '课文', sentences: [{ id: 's1', text: 'Hello', zh: '你好', audio: '', pdfPage: 1, targets: [], boxes: [], semanticChunks: [] }] }] }],
    },
  })
  return { reader, unit }
}

it('offers a single unit reading task without a skip control', async () => {
  const { unit, reader } = setupPreview('not_started')
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  const intro = await hero().findByRole('link', { name: '开始点读' })
  expect(intro.getAttribute('href')).toBe('/books/pep-test-g3a/preview?unit=' + unit.id)
  expect(hero().queryByRole('link', { name: '直接学单词' })).toBeNull()
  expect(reader).toHaveBeenCalled()
})

it('does not suggest reading again once learning has started', async () => {
  const { unit, reader } = setupPreview('in_progress')
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  expect((await hero().findByRole('link', { name: '继续学习' })).getAttribute('href')).toBe('/unit/' + unit.id)
  expect(reader).not.toHaveBeenCalled()
})

it('keeps a direct lesson link if the preview fails', async () => {
  const { unit, reader } = setupPreview('not_started')
  reader.mockRejectedValue(new Error('offline'))
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  await screen.findByText('老师还没有布置作业。')
  expect(reader).toHaveBeenCalled()
  expect(hero().getByRole('link').getAttribute('href')).toBe('/unit/' + unit.id)
})

it('refreshes a stale catalog before offering a newly granted lesson', async () => {
  const { unit } = setupPreview('not_started')
  vi.mocked(content.loadIndex).mockResolvedValueOnce({
    schemaVersion: '1.0', textbook: { id: 'pep-test', name: 'PEP' }, units: [],
  })
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  const link = await hero().findByRole('link', { name: '开始点读' })
  expect(link.getAttribute('href')).toContain('unit=' + unit.id)
  expect(content.loadIndex).toHaveBeenCalledTimes(2)
})

it('makes additional learning optional after teacher assignments are finished', async () => {
  const {unit} = setupPreview('not_started')
  const home = useSession.getState().home!
  useSession.setState({ home: { ...home, assignments: [
    { id:'a', unitId: unit.id, createdAt:'2026-12-12T13:00:00Z', progressStatus:'completed' },
  ] } })
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  await hero().findByText(/任务都完成啦/)
  expect(screen.getByText(/没有截止时间/).textContent).toContain('已完成')
})
