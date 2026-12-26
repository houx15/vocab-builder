import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()
const mockDelete = vi.fn()

vi.mock('../lib/api', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: vi.fn(),
    PATCH: vi.fn(),
    PUT: vi.fn(),
    DELETE: (...args: unknown[]) => mockDelete(...args),
  },
  call: async (p: Promise<{ data?: unknown; error?: unknown }>) => {
    const r = await p
    if (r.error) throw r.error
    return r.data
  },
  setUnauthorizedHandler: vi.fn(() => () => {}),
  ApiFailure: class ApiFailure extends Error {
    status = 500
    body?: { code?: string; message?: string }
  },
}))

import { useTeacherAuth } from './auth'
import { clearTeacherCache, deleteStudent, invalidateAll, useGroups, useMarkingQueue, useTask, useTaskReport } from './data'

function GroupsProbe() {
  const q = useGroups()
  return (
    <div>
      {q.data ? `groups:${q.data.items.length}` : 'loading'}
      {q.fresh ? ' fresh' : ' stale'}
      {q.error ? ` err:${q.error}` : ''}
    </div>
  )
}

function TaskProbe({ id }: { id: string }) {
  const q = useTask(id)
  return <div>{q.data ? `task:${q.data.id}` : 'loading'}</div>
}

function QueueProbe({ open }: { open: boolean }) {
  const q = useMarkingQueue('submitted', open)
  return (
    <div>
      {q.data ? `queue:${q.data.items.length}` : 'queue:empty'}
      {q.error ? ` qerr:${q.error}` : ''}
    </div>
  )
}

function ReportProbe({ id }: { id: string }) {
  const q = useTaskReport(id)
  return <div>{q.data ? `recipients:${q.data.recipients.length}` : 'report:loading'}</div>
}

afterEach(() => {
  cleanup()
  clearTeacherCache()
  localStorage.clear()
  useTeacherAuth.setState({ status: 'unknown', session: null })
  vi.clearAllMocks()
})

describe('teacher data cache & cross-tab auth (Cause A)', () => {
  it('only refetches mounted queries on invalidateAll() and keeps stale data with error on failure', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/groups') return { data: { items: [{ id: 'g1', name: '一班', memberCount: 1, createdAt: '' }] } }
      if (path === '/tasks/{id}') return { data: { id: 't1', units: [], recipients: [] } }
      return { data: {} }
    })

    const groupsView = render(<GroupsProbe />)
    const taskView = render(<TaskProbe id="t1" />)
    await screen.findByText('groups:1 fresh')
    await screen.findByText('task:t1')

    // Unmount task detail page, then run global write invalidation
    taskView.unmount()
    await act(async () => {
      invalidateAll()
    })

    // Mounted /groups refetches; closed /tasks/{id} is evicted and NOT refetched in background
    expect(mockGet.mock.calls.filter((c) => c[0] === '/groups').length).toBe(2)
    expect(mockGet.mock.calls.filter((c) => c[0] === '/tasks/{id}').length).toBe(1)

    // If refresh fails, stale data remains visible with fresh=false and error set
    mockGet.mockResolvedValueOnce({ error: new Error('网络中断') })
    await act(async () => {
      invalidateAll()
    })
    await screen.findByText(/groups:1 stale err:/)
    groupsView.unmount()
  })

  it('re-fetches marking queue when closed and reopened so new papers appear immediately', async () => {
    let papers = 0
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/dictations/queue') {
        return { data: { items: Array.from({ length: papers }, (_, i) => ({ id: `p${i}` })) } }
      }
      return { data: {} }
    })

    const view = render(<QueueProbe open />)
    await screen.findByText('queue:0')

    // Close drawer, student submits a new paper, reopen drawer
    view.rerender(<QueueProbe open={false} />)
    papers = 1
    view.rerender(<QueueProbe open />)
    await screen.findByText('queue:1')
    expect(mockGet.mock.calls.filter((c) => c[0] === '/dictations/queue').length).toBe(2)
  })

  it('evicts cached report after deleting a pupil so returning to the report fetches fresh data', async () => {
    let recipients = [{ studentId: 's1', nickname: '林小禾' }, { studentId: 's2', nickname: '周小禾' }]
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/tasks/{id}/report') return { data: { id: 't1', recipients } }
      return { data: {} }
    })
    mockDelete.mockResolvedValue({ data: undefined })

    const view = render(<ReportProbe id="t1" />)
    await screen.findByText('recipients:2')
    view.unmount()

    // Teacher goes to Students page and deletes s2
    recipients = [{ studentId: 's1', nickname: '林小禾' }]
    await deleteStudent({ id: 's2', studentNumber: '102', displayName: '周小禾', textbookId: 'tb1', groupIds: [], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' })

    // Returning to report fetches fresh server data without deleted s2
    const view2 = render(<ReportProbe id="t1" />)
    await screen.findByText('recipients:1')
    expect(mockGet.mock.calls.filter((c) => c[0] === '/tasks/{id}/report').length).toBe(2)
    view2.unmount()
  })

  it('drops in-flight requests from Account A and clears cache on cross-tab account switch/logout', async () => {
    const resolvers: Array<(v: unknown) => void> = []
    mockGet.mockImplementation((path: string) => {
      if (path === '/groups') {
        return new Promise((res) => {
          resolvers.push(res)
        })
      }
      return Promise.resolve({ data: {} })
    })

    useTeacherAuth.setState({
      status: 'in',
      session: { csrfToken: 'c1', expiresAt: '', user: { id: 'teacher-A', displayName: '甲老师', userType: 'teacher' } },
    })

    const view = render(<GroupsProbe />)
    expect(screen.getByText(/loading/)).toBeTruthy()
    expect(resolvers.length).toBe(1)

    // Another tab logs out Account A and logs in Account B
    let outcome = ''
    await act(async () => {
      outcome = useTeacherAuth.getState().syncFromStorage(JSON.stringify({ userId: 'teacher-B' }))
    })
    expect(outcome).toBe('switched')
    expect(useTeacherAuth.getState().session).toBeNull()

    // Account A's late in-flight response (resolvers[0]) arrives now — must be ignored and never painted!
    await act(async () => {
      resolvers[0]({ data: { items: [{ id: 'gA', name: '甲老师秘密班', memberCount: 9, createdAt: '' }] } })
    })
    expect(screen.queryByText(/groups:1/)).toBeNull()

    // Another tab signs out completely
    await act(async () => {
      outcome = useTeacherAuth.getState().syncFromStorage(JSON.stringify({ userId: null }))
    })
    expect(outcome).toBe('logged_out')
    expect(useTeacherAuth.getState().status).toBe('out')
    view.unmount()
  })
})
