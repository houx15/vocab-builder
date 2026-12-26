import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()
const mockDelete = vi.fn()

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    api: {
      GET: (...args: unknown[]) => mockGet(...args),
      POST: vi.fn(),
      PATCH: vi.fn(),
      PUT: vi.fn(),
      DELETE: (...args: unknown[]) => mockDelete(...args),
    },
  }
})

import { ApiFailure, call, setAccountMismatchHandler, setExpectedAccount } from '../lib/api'
import { useTeacherAuth } from './auth'
import { clearTeacherCache, deleteStudent, invalidateAll, useGroups, useMarkingQueue, useStudentProgress, useTask, useTaskReport } from './data'

function okRes<T>(data: T, headers?: Record<string, string>) {
  return { data, response: new Response(null, { status: 200, headers }) }
}

function errRes(status: number, code: string, message: string, headers?: Record<string, string>) {
  return { error: { code, message }, response: new Response(null, { status, headers }) }
}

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

function ProgressProbe({ id }: { id: string }) {
  const q = useStudentProgress(id)
  return (
    <div>
      {q.data ? `student:${q.data.student.displayName}` : 'student:none'}
      {q.errorStatus ? ` status:${q.errorStatus}` : ''}
      {q.error ? ` err:${q.error}` : ''}
    </div>
  )
}

afterEach(() => {
  cleanup()
  clearTeacherCache()
  setExpectedAccount(null)
  localStorage.clear()
  useTeacherAuth.setState({ status: 'unknown', session: null })
  vi.clearAllMocks()
})

describe('teacher data cache, 404/403 eviction & X-Auth-User gate (Cause A + Gates 1 & 4)', () => {
  it('only refetches mounted queries on invalidateAll() and keeps stale data on 5xx failure', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/groups') return okRes({ items: [{ id: 'g1', name: '一班', memberCount: 1, createdAt: '' }] })
      if (path === '/tasks/{id}') return okRes({ id: 't1', units: [], recipients: [] })
      return okRes({})
    })

    const groupsView = render(<GroupsProbe />)
    const taskView = render(<TaskProbe id="t1" />)
    await screen.findByText('groups:1 fresh')
    await screen.findByText('task:t1')

    taskView.unmount()
    await act(async () => {
      invalidateAll()
    })

    expect(mockGet.mock.calls.filter((c) => c[0] === '/groups').length).toBe(2)
    expect(mockGet.mock.calls.filter((c) => c[0] === '/tasks/{id}').length).toBe(1)

    // On 503 failure, stale data remains visible alongside error
    mockGet.mockResolvedValueOnce(errRes(503, 'unavailable', '服务暂时不可用'))
    await act(async () => {
      invalidateAll()
    })
    await screen.findByText(/groups:1 stale err:服务暂时不可用/)
    groupsView.unmount()
  })

  it('Gate 4: clears cached data immediately on 404 or 403 (deleted student profile)', async () => {
    mockGet.mockResolvedValueOnce(okRes({ student: { id: 's1', displayName: '林小禾' } }))
    const view = render(<ProgressProbe id="s1" />)
    await screen.findByText('student:林小禾')

    // Student deleted -> refresh returns 404 -> old student data MUST vanish immediately!
    mockGet.mockResolvedValueOnce(errRes(404, 'not_found', '找不到学生。'))
    await act(async () => {
      invalidateAll()
    })
    await screen.findByText(/student:none status:404/)
    expect(screen.queryByText(/林小禾/)).toBeNull()

    // 403 forbidden also clears cached data immediately
    mockGet.mockResolvedValueOnce(okRes({ student: { id: 's1', displayName: '林小禾' } }))
    await act(async () => {
      invalidateAll()
    })
    await screen.findByText('student:林小禾')
    mockGet.mockResolvedValueOnce(errRes(403, 'forbidden', '没有权限。'))
    await act(async () => {
      invalidateAll()
    })
    await screen.findByText(/student:none status:403/)
    expect(screen.queryByText(/林小禾/)).toBeNull()
    view.unmount()
  })

  it('re-fetches marking queue when closed and reopened so new papers appear immediately', async () => {
    let papers = 0
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/dictations/queue') {
        return okRes({ items: Array.from({ length: papers }, (_, i) => ({ id: `p${i}` })) })
      }
      return okRes({})
    })

    const view = render(<QueueProbe open />)
    await screen.findByText('queue:0')

    view.rerender(<QueueProbe open={false} />)
    papers = 1
    view.rerender(<QueueProbe open />)
    await screen.findByText('queue:1')
    expect(mockGet.mock.calls.filter((c) => c[0] === '/dictations/queue').length).toBe(2)
  })

  it('evicts cached report after deleting a pupil so returning to the report fetches fresh data', async () => {
    let recipients = [{ studentId: 's1', nickname: '林小禾' }, { studentId: 's2', nickname: '周小禾' }]
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/tasks/{id}/report') return okRes({ id: 't1', recipients })
      return okRes({})
    })
    mockDelete.mockResolvedValue(okRes(undefined))

    const view = render(<ReportProbe id="t1" />)
    await screen.findByText('recipients:2')
    view.unmount()

    recipients = [{ studentId: 's1', nickname: '林小禾' }]
    await deleteStudent({ id: 's2', studentNumber: '102', displayName: '周小禾', textbookId: 'tb1', groupIds: [], books: [], currentBookId: null, lastActiveAt: null, createdAt: '' })

    const view2 = render(<ReportProbe id="t1" />)
    await screen.findByText('recipients:1')
    expect(mockGet.mock.calls.filter((c) => c[0] === '/tasks/{id}/report').length).toBe(2)
    view2.unmount()
  })

  it('Gate 1: API client drops mismatched X-Auth-User answers (e.g. student logged in another tab) and notifies mismatch handler', async () => {
    setExpectedAccount('teacher:tA')
    const onMismatch = vi.fn()
    const off = setAccountMismatchHandler(onMismatch)

    await expect(
      call(
        Promise.resolve({
          data: { secret: 'wrong-account' },
          response: new Response(null, { status: 200, headers: { 'X-Auth-User': 'student:s1' } }),
        }),
      ),
    ).rejects.toThrow(ApiFailure)

    expect(onMismatch).toHaveBeenCalledWith('student:s1')
    off()
  })

  it('Gate 1: drops in-flight requests from Account A when another tab switches to teacher B or student S1', async () => {
    const resolvers: Array<(v: unknown) => void> = []
    mockGet.mockImplementation((path: string) => {
      if (path === '/groups') {
        return new Promise((res) => {
          resolvers.push(res)
        })
      }
      return Promise.resolve(okRes({}))
    })

    useTeacherAuth.setState({
      status: 'in',
      session: { csrfToken: 'c1', expiresAt: '', user: { id: 'teacher-A', displayName: '甲老师', userType: 'teacher' } },
    })

    const view = render(<GroupsProbe />)
    expect(screen.getByText(/loading/)).toBeTruthy()
    expect(resolvers.length).toBe(1)

    // Another tab logs in as a STUDENT -> teacher session must log out and clear cache!
    let outcome = ''
    await act(async () => {
      outcome = useTeacherAuth.getState().syncAccount('student:s1')
    })
    expect(outcome).toBe('logged_out')
    expect(useTeacherAuth.getState().status).toBe('out')
    expect(useTeacherAuth.getState().session).toBeNull()

    // Account A's late in-flight response arrives now — must be ignored and never painted!
    await act(async () => {
      resolvers[0](okRes({ items: [{ id: 'gA', name: '甲老师秘密班', memberCount: 9, createdAt: '' }] }))
    })
    expect(screen.queryByText(/groups:1/)).toBeNull()
    view.unmount()
  })

  it('visibility check ignores transient network/5xx errors and only signs out on 401 or different account', async () => {
    const { TeacherApp } = await import('./TeacherApp')
    const { MemoryRouter, Route, Routes } = await import('react-router-dom')
    useTeacherAuth.setState({
      status: 'in',
      session: { csrfToken: 'c1', expiresAt: '', user: { id: 'teacher-A', displayName: '甲老师', userType: 'teacher' } },
    })
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return errRes(503, 'unavailable', '服务忙')
      return okRes({ items: [], tasks: [], timezone: 'Asia/Shanghai', pendingMark: 0, checkedIn: [], inactive: [], weakWords: [] })
    })

    const view = render(
      <MemoryRouter initialEntries={['/teacher/data']}>
        <Routes>
          <Route path="/teacher/*" element={<TeacherApp />} />
        </Routes>
      </MemoryRouter>,
    )

    // Simulate returning to tab while server returns 503
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    // Teacher stays signed in (session NOT cleared!)
    expect(useTeacherAuth.getState().status).toBe('in')
    expect(useTeacherAuth.getState().session?.user.id).toBe('teacher-A')

    // Now returning to tab gets explicit 401 -> signs out cleanly
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return errRes(401, 'unauthorized', '请先登录。')
      return okRes({})
    })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(useTeacherAuth.getState().status).toBe('out')
    view.unmount()
  })
})
