import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()

vi.mock('../lib/api', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: vi.fn(),
    PATCH: vi.fn(),
    PUT: vi.fn(),
    DELETE: vi.fn(),
  },
  call: async (p: Promise<{ data?: unknown; error?: unknown }>) => {
    const r = await p
    if (r.error) throw r.error
    return r.data
  },
  ApiFailure: class ApiFailure extends Error {
    status = 500
    body?: { code?: string; message?: string }
  },
}))

import { clearTeacherCache, invalidate, useGroups, useTask } from './data'

function GroupsProbe() {
  const q = useGroups()
  return (
    <div>
      {q.data ? `groups:${q.data.items.length}` : 'loading'}
      {q.error ? ` err:${q.error}` : ''}
    </div>
  )
}

function TaskProbe({ id }: { id: string }) {
  const q = useTask(id)
  return <div>{q.data ? `task:${q.data.id}` : 'loading'}</div>
}

afterEach(() => {
  cleanup()
  clearTeacherCache()
  vi.clearAllMocks()
})

describe('teacher data cache (Finding 10)', () => {
  it('only refetches mounted queries on invalidate() and skips unmounted task entries', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/groups') return { data: { items: [{ id: 'g1', name: '一班', memberCount: 1, createdAt: '' }] } }
      if (path === '/tasks/{id}') return { data: { id: 't1', units: [], recipients: [] } }
      return { data: {} }
    })

    const groupsView = render(<GroupsProbe />)
    const taskView = render(<TaskProbe id="t1" />)
    await screen.findByText('groups:1')
    await screen.findByText('task:t1')
    expect(mockGet).toHaveBeenCalledTimes(2)

    // Unmount task detail page, then invalidate both prefixes
    taskView.unmount()
    await act(async () => {
      invalidate('groups', 'task:')
    })

    // Only the mounted /groups query refetches; unmounted /tasks/{id} is evicted, not refetched
    const groupCalls = mockGet.mock.calls.filter((c) => c[0] === '/groups').length
    const taskCalls = mockGet.mock.calls.filter((c) => c[0] === '/tasks/{id}').length
    expect(groupCalls).toBe(2)
    expect(taskCalls).toBe(1)

    // If a refresh fails, stale data remains visible alongside error
    mockGet.mockResolvedValueOnce({ error: new Error('网络中断') })
    await act(async () => {
      invalidate('groups')
    })
    await screen.findByText(/groups:1 err:/)
    groupsView.unmount()
  })
})
