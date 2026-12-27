import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { Paper } from './pages/DictationReviewPage'

vi.mock('./data', () => ({ invalidateAll: vi.fn(), useTeacherBase: () => '/teacher', errMessage: String }))
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('marks all and immediately toggles each field without changing other decisions', async () => {
  const paper = { id: 'x', words: [{ text: 'sample', pos: 'n.', zh: '示例' }], verdicts: [], revision: '0', comment: '', status: 'submitted' }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: paper, response: new Response() } as never)
  const revisions: string[] = []
  const post = vi.spyOn(api, 'POST').mockImplementation(async (_url, opts) => {
    const { body } = opts as { body: { revision: string } }
    revisions.push(body.revision)
    return { data: { ...paper, ...body, status: 'published', revision: String(revisions.length) }, response: new Response() } as never
  })
  render(<MemoryRouter><Paper id="x" /></MemoryRouter>)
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
  expect(revisions).toEqual(['0','1','2','3','4','5','6'])
})

it('opens the numbered photo box and only resolves the selected question', async () => {
  const words = [{ text: 'sample' }, { text: 'example' }]
  const waiting = { spelling: 'unclear', meaning: 'unclear', pos: 'unclear' }
  const paper = {
    id: 'x', words, verdicts: [waiting, waiting], automatic: true, revision: 'v', comment: '', status: 'published',
    photos: ['AA=='], boxes: { 0: { page: 0, x: 10, y: 10, width: 240, height: 100 } },
  }
  vi.spyOn(api, 'GET').mockResolvedValue({ data: paper, response: new Response() } as never)
  const post = vi.spyOn(api, 'POST').mockImplementation(async (_url, opts) => {
    const { body } = opts as { body: { verdicts: unknown[] } }
    return { data: { ...paper, ...body }, response: new Response() } as never
  })
  render(<MemoryRouter><Paper id="x" /></MemoryRouter>)
  fireEvent.click(await screen.findByLabelText('批改第 1 题'))
  const popup = await screen.findByRole('dialog')
  fireEvent.click(within(popup).getByLabelText('第 1 题全对'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('1/1'))
  expect(screen.getByRole('status').textContent).toContain('待复核 1 词')
  expect(post).toHaveBeenCalledTimes(1)
})
