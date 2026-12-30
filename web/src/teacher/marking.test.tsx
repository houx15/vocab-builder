import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { Paper } from './pages/DictationReviewPage'

vi.mock('./data', () => ({
  invalidateAll: vi.fn(),
  useMarkingQueue: () => ({ data: { items: [{ id: 'next' }] } }),
  useTeacherBase: () => '/teacher',
  errMessage: String,
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('marks all and immediately toggles each field without changing other decisions', async () => {
  const paper = {
    id: 'x',
    words: [{ text: 'sample', pos: 'n.', zh: '示例' }],
    verdicts: [],
    revision: '0',
    comment: '',
    status: 'submitted',
  }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: paper, response: new Response() } as never)
  const revisions: string[] = []
  const post = vi.spyOn(api, 'POST').mockImplementation(async (_url, opts) => {
    const { body } = opts as { body: { revision: string } }
    revisions.push(body.revision)
    return {
      data: { ...paper, ...body, status: 'published', revision: String(revisions.length) },
      response: new Response(),
    } as never
  })
  render(
    <MemoryRouter>
      <Paper id="x" />
    </MemoryRouter>,
  )
  fireEvent.click(await screen.findByText('整卷全对'))
  await screen.findByText(/拼写 100%/)
  for (const label of ['词性', '释义', '拼写']) {
    const field = screen.getByLabelText('第 1 题' + label)
    fireEvent.click(field)
    await waitFor(() => expect(field.getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByRole('status').textContent).toContain(label === '拼写' ? '拼写 0%' : '拼写 100%')
    fireEvent.click(field)
    await waitFor(() => expect(field.getAttribute('aria-pressed')).toBe('false'))
  }
  expect(post).toHaveBeenCalledTimes(7)
  expect(revisions).toEqual(['0', '1', '2', '3', '4', '5', '6'])
})

it('marks spelling on the photo without guessing other fields, ignores a pan and undoes', async () => {
  const words = [{ text: 'sample' }, { text: 'example' }]
  const waiting = { spelling: 'unclear', meaning: 'unclear', pos: 'unclear' }
  const paper = {
    id: 'x',
    words,
    verdicts: [waiting, waiting],
    automatic: true,
    revision: 'v',
    comment: '',
    status: 'published',
    photos: ['AA=='],
    boxes: { 0: { page: 0, x: 10, y: 10, width: 240, height: 100 } },
  }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: paper, response: new Response() } as never)
  const post = vi.spyOn(api, 'POST').mockImplementation(async (_url, opts) => {
    const { body } = opts as { body: { verdicts: unknown[] } }
    return { data: { ...paper, ...body }, response: new Response() } as never
  })
  render(
    <MemoryRouter>
      <Paper id="x" />
    </MemoryRouter>,
  )
  const tile = await screen.findByLabelText('第 1 题 sample')
  fireEvent.pointerDown(tile, { clientX: 20, clientY: 10, buttons: 1, isPrimary:true })
  fireEvent.pointerMove(tile, { clientX: 55, clientY: 20, buttons:1 })
  fireEvent.pointerUp(tile)
  fireEvent.click(tile, { detail: 1 })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(tile)
  fireEvent.click((await screen.findAllByText('错'))[0])
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('0/1'))
  expect(post).toHaveBeenCalledWith('/dictations/{id}/publish',expect.objectContaining({body:expect.objectContaining({verdicts:[{...waiting,spelling:'wrong'},waiting]})}))
  fireEvent.click(tile)
  fireEvent.click((await screen.findAllByText('对'))[0])
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('1/1'))
  expect(screen.getByRole('status').textContent).toContain('待复核 1 词')
  expect(post).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('其余全对')).toBeNull()
})

it('leaves all fields of misspelt and blank rows alone when marking the rest', async () => {
  const verdicts = ['wrong', 'blank', 'correct', 'unclear'].map(spelling => ({ spelling, pos: 'unclear', meaning: 'unclear' }))
  const paper = { id: 'x', words: verdicts.map(() => ({ text: 'sample' })), verdicts, revision: '0', comment: '', status: 'submitted' }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: paper, response: new Response() } as never)
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: paper, response: new Response() } as never)
  render(<MemoryRouter><Paper id="x" /></MemoryRouter>)
  fireEvent.click(await screen.findByText('其余全对'))
  const right = { spelling: 'correct', pos: 'correct', meaning: 'correct' }
  await waitFor(() => expect(post).toHaveBeenCalledWith('/dictations/{id}/publish',
    expect.objectContaining({ body: expect.objectContaining({ verdicts: [...verdicts.slice(0, 2), right, right] }) })))
})

it.each(['spelling', 'pos', 'meaning'].flatMap(field => ['对', '错'].map(choice => ({ field, choice }))))('settles an appeal with $field $choice', async ({field, choice}) => {
  const verdict = { spelling: 'blank', pos: 'blank', meaning: 'blank' }
  const paper = {
    id: 'x', words: [{ text: 'sample', pos: 'n.', zh: '示例' }], verdicts: [verdict],
    readings: [{ appeal: 'pending' }], automatic: true, revision: 'v', status: 'published',
    comment: '', photos: ['AA=='], boxes: { 0: { page: 0, x: 20, y: 20, width: 200, height: 60 } },
  }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: paper, response: new Response() } as never)
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: paper, response: new Response() } as never)
  render(<MemoryRouter><Paper id="x" /></MemoryRouter>)
  fireEvent.click(await screen.findByLabelText('第 1 题 sample'))
  expect(screen.queryByText('维持')).toBeNull()
  fireEvent.click((await screen.findAllByText(choice))[['spelling', 'pos', 'meaning'].indexOf(field)])
  await waitFor(() => expect(post).toHaveBeenCalledWith('/dictations/{id}/publish', expect.objectContaining({
    body: expect.objectContaining({ resolve: 0, verdicts: [{ ...verdict, [field]: choice === '对' ? 'correct' : 'blank' }] }),
  })))
})
