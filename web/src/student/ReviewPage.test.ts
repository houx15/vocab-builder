import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { loadReviewLists, prefetchReview } from '../lib/prefetch'
import { useSession } from '../lib/session'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  useSession.setState({ student: null })
})

it('prefetches both lists per student on a shared device and keeps offline results separate', async () => {
  const get = vi.spyOn(api, 'GET')
  for (const id of ['alice', 'bob']) {
    useSession.setState({ student: { id, displayName: id, userType: 'student' } })
    get.mockResolvedValueOnce({ data: { items: [], id }, response: new Response() })
    get.mockResolvedValueOnce({ data: { items: [], id }, response: new Response() })
    await prefetchReview()
    await prefetchReview()
  }
  expect(get).toHaveBeenCalledTimes(4)
  get.mockRejectedValue(new Error('offline'))
  for (const id of ['alice', 'bob']) {
    const lists = await loadReviewLists(id)
    expect(lists).toEqual([{ items: [], id }, { items: [], id }])
  }
  await expect(loadReviewLists('someone-else')).rejects.toMatchObject({ status: 0 })
})
