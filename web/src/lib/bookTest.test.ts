import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadPending, sendAnswer } from './bookTest'

const post = vi.hoisted(() => vi.fn())
const student = vi.hoisted(() => ({ id: 'alice' }))
vi.mock('./api', async (importOriginal) => ({ ...(await importOriginal<typeof import('./api')>()), api: { POST: post } }))
vi.mock('./session', () => ({ useSession: { getState: () => ({ student }) } }))

const first = { id: 'first', wordId: 'sheep', answer: 'sheep', clientTs: new Date().toISOString() }
const second = { ...first, id: 'second', wordId: 'cow', answer: 'cow' }
const success = { data: { position: 1 }, response: new Response() }

beforeEach(() => {
  student.id = 'alice'
  post.mockReset().mockRejectedValue(new Error('offline'))
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('retains an offline answer even when an earlier upload succeeds afterwards', async () => {
  let finish!: () => void
  post.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve(success) }))
  const slow = sendAnswer('quiz', first)
  await sendAnswer('quiz', second)
  finish()
  await slow
  expect(loadPending('quiz')).toEqual([second])
  post.mockResolvedValueOnce(success)
  await sendAnswer('quiz', null)
  expect(post.mock.lastCall![1].body.answers).toEqual([second])
  expect(loadPending('quiz')).toEqual([])
})

it('keeps answers separate when children take the same test on one tablet', async () => {
  await sendAnswer('quiz', first)
  student.id = 'bob'
  await sendAnswer('quiz', null)
  expect(post).toHaveBeenCalledTimes(1)
  await sendAnswer('quiz', second)
  expect(loadPending('quiz')).toEqual([second])
  student.id = 'alice'
  expect(loadPending('quiz')).toEqual([first])
})

it('can hand in after a failed upload when storage writes are unavailable', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  await sendAnswer('quota', first)
  expect(loadPending('quota')).toEqual([first])
  post.mockResolvedValueOnce(success)
  await sendAnswer('quota', null)
  expect(post.mock.lastCall![1].body.answers).toEqual([first])
  expect(loadPending('quota')).toEqual([])
})
