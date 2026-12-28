// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import {
  clearDictationDrafts,
  enqueueDictationCheck,
  enqueueDictationPhotos,
  enqueueReading,
  flushOutbox,
  listOutbox,
  loadCheckDraft,
  loadPhotoDraft,
  resetOutboxForTests,
  saveCheckDraft,
  savePhotoDraft,
} from './outbox'
import { useSession } from './session'

const initial = useSession.getState()

function setStudent(id: string) {
  useSession.setState({
    status: 'student',
    student: { id, displayName: `学生${id}`, studentNumber: id, userType: 'student' },
    loadHome: async () => null,
    loadGarden: async () => null,
  })
}

beforeEach(async () => {
  await resetOutboxForTests()
  setStudent('s-a')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await resetOutboxForTests()
  useSession.setState(initial)
})

describe('Unified pupil outbox & drafts (Piece B: Codex 2 & 4)', () => {
  it('keeps reading receipt pending on 401 and flushes it after the same student signs back in', async () => {
    let authed = false
    vi.spyOn(api, 'POST').mockImplementation((() => {
      if (!authed) {
        return Promise.resolve({
          error: { code: 'unauthorized', message: '请先登录。' },
          response: new Response(null, { status: 401 }),
        })
      }
      return Promise.resolve({ data: undefined, response: new Response(null, { status: 204 }) })
    }) as never)

    const ok1 = await enqueueReading('u1')
    expect(ok1).toBe(false)
    const after401 = await listOutbox('s-a')
    expect(after401).toHaveLength(1)
    expect(after401[0].state).toBe('pending')

    // Student B logs in -> must NOT see or delete Student A's pending item
    setStudent('s-b')
    expect(await listOutbox('s-b')).toHaveLength(0)
    expect(await listOutbox('s-a')).toHaveLength(1)

    // Student A logs back in -> flush delivers it and clears the outbox
    authed = true
    setStudent('s-a')
    const flushed = await flushOutbox('s-a')
    expect(flushed).toBe(true)
    expect(await listOutbox('s-a')).toHaveLength(0)
  })

  it('never drops entry B when B is enqueued while A is still flushing', async () => {
    let resolveA!: (v: unknown) => void
    const calls: string[] = []
    vi.spyOn(api, 'POST').mockImplementation(((_path: string, opts?: { body?: { unitId?: string } }) => {
      const u = opts?.body?.unitId ?? ''
      calls.push(u)
      if (u === 'u-a') {
        return new Promise((res) => {
          resolveA = res
        })
      }
      return Promise.resolve({ data: undefined, response: new Response(null, { status: 204 }) })
    }) as never)

    const pA = enqueueReading('u-a')
    // Wait a tick so A is in-flight
    await new Promise((r) => setTimeout(r, 5))
    const pB = enqueueReading('u-b')
    resolveA({ data: undefined, response: new Response(null, { status: 204 }) })

    const [okA, okB] = await Promise.all([pA, pB])
    expect(okA).toBe(true)
    expect(okB).toBe(true)
    expect(calls).toEqual(['u-a', 'u-b'])
    expect(await listOutbox('s-a')).toHaveLength(0)
  })

  it('marks final 4xx refusal as failed instead of silently deleting it', async () => {
    vi.spyOn(api, 'POST').mockResolvedValue({
      error: { code: 'teacher_marks', message: '这份听写由老师批改。' },
      response: new Response(null, { status: 409 }),
    } as never)

    const ok = await enqueueDictationCheck('d1', [{ spelling: 'correct', meaning: 'correct', pos: 'correct' }])
    expect(ok).toBe(false)
    const items = await listOutbox('s-a')
    expect(items).toHaveLength(1)
    expect(items[0].state).toBe('failed')
    expect(items[0].error).toBe('这份听写由老师批改。')
  })

  it('persists photo and self-check drafts per student across unmount/reopen and enforces size cap', async () => {
    const smallBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' })
    const saved = await savePhotoDraft('s-a', 'd1', [
      { id: 'p1', blob: smallBlob, width: 100, height: 100, problem: null },
    ])
    expect(saved).toBe(true)
    expect(await loadPhotoDraft('s-a', 'd1')).toHaveLength(1)
    expect(await loadPhotoDraft('s-b', 'd1')).toHaveLength(0)

    await saveCheckDraft('s-a', 'd2', [{ spelling: 'wrong', meaning: 'correct', pos: 'correct' }])
    const loadedCheck = await loadCheckDraft('s-a', 'd2')
    expect(loadedCheck?.[0].spelling).toBe('wrong')

    await clearDictationDrafts('s-a', 'd1')
    expect(await loadPhotoDraft('s-a', 'd1')).toHaveLength(0)

    // Oversized photo draft rejected cleanly
    const huge = new Blob([new Uint8Array(5 * 1024 * 1024)], { type: 'image/jpeg' })
    expect(await savePhotoDraft('s-a', 'd3', [{ id: 'big', blob: huge, width: 100, height: 100, problem: null }])).toBe(false)

    // Offline photo enqueue stays pending until network returns
    vi.spyOn(api, 'POST').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { id: 'd4', studentId: 's-a', status: 'submitted' }, response: new Response(null, { status: 200 }) } as never)
    expect(await enqueueDictationPhotos('d4', ['abc'])).toBe(false)
    expect((await listOutbox('s-a')).filter((e) => e.state === 'pending')).toHaveLength(1)
    expect(await flushOutbox('s-a')).toBe(true)
    expect((await listOutbox('s-a')).filter((e) => e.state === 'pending')).toHaveLength(0)
  })
})

it('replays offline study intervals only for the original account', async () => {
  const { enqueueStudyTime } = await import('./outbox')
  const post = vi.spyOn(api, 'POST').mockRejectedValueOnce(new TypeError('offline'))
  const end = Date.now()
  const slice = { part: 'learn' as const, start: new Date(end - 10000).toISOString(), end: new Date(end).toISOString() }
  await enqueueStudyTime('s-a', slice)
  expect(await listOutbox('s-a')).toHaveLength(1)
  await flushOutbox('s-a')
  setStudent('s-b')
  await flushOutbox('s-b')
  expect(post).toHaveBeenCalledTimes(1)
  post.mockResolvedValueOnce({ data: { accepted: true }, response: new Response() } as never)
  setStudent('s-a')
  await flushOutbox('s-a')
  expect(post).toHaveBeenLastCalledWith('/me/study-time/batch', { headers: { 'X-Pupil-ID': 's-a' }, body: { slices: [expect.objectContaining({ part: 'learn', durationMs: 10000 })] } })
  expect(await listOutbox('s-a')).toHaveLength(0)
})

it('keeps timing invisible and batches refused slices without a notice', async () => {
  const { enqueueStudyTime, hasVolatileWork } = await import('./outbox')
  const post = vi.spyOn(api, 'POST').mockRejectedValue(new TypeError('offline'))
  const slice = { part: 'read' as const, start: new Date(Date.now() - 10000).toISOString(), end: new Date().toISOString() }
  await enqueueStudyTime('s-a', slice)
  await enqueueStudyTime('s-a', slice)
  expect(hasVolatileWork('s-a')).toBe(false)
  expect(post).not.toHaveBeenCalled()
  post.mockClear().mockResolvedValue({ error: { code: 'invalid', message: 'invalid' }, response: new Response(null, { status: 400 }) } as never)
  await flushOutbox('s-a')
  // One batch, then two isolated refusals, each tried on both wire formats.
  expect(post).toHaveBeenCalledTimes(6)
  expect(await listOutbox('s-a')).toHaveLength(0)
})

const makeSlice = (unitId: string) => ({
  part: 'read' as const, unitId, start: new Date(Date.now()-2000).toISOString(), end: new Date().toISOString(),
})
const invalidSlice = { error: { code: 'validation_failed', message: 'invalid' }, response: new Response(null, { status: 400 }) }
const acceptedSlice = { data: { accepted: true }, response: new Response() }

it('retries a rollback with identical slices except for endedAt', async () => {
  const { enqueueStudyTime } = await import('./outbox')
  const post = vi.spyOn(api, 'POST').mockResolvedValueOnce(invalidSlice as never).mockResolvedValueOnce(acceptedSlice as never)
  await enqueueStudyTime('s-a', makeSlice('one'))
  await enqueueStudyTime('s-a', makeSlice('two'))
  await flushOutbox()
  expect(post).toHaveBeenCalledTimes(2)
  const [first, second] = post.mock.calls.map(c => (c[1] as {body:{slices:Record<string,unknown>[]}}).body.slices)
  expect(first[0].endedAt).toBeTruthy()
  expect(second).toEqual(first.map(s => ({ ...s, endedAt: undefined })))
  expect(second[0]).not.toHaveProperty('endedAt')
  expect(await listOutbox('s-a')).toHaveLength(0)
})

it('isolates a refused timing slice from its neighbours', async () => {
  const { enqueueStudyTime } = await import('./outbox')
  const saved: string[] = []
  vi.spyOn(api, 'POST').mockImplementation((async (_path: string, {body}: {body:{slices:{unitId:string}[]}}) => {
    const units = body.slices.map(x => x.unitId)
    if (units.includes('bad')) return invalidSlice
    saved.push(...units)
    return acceptedSlice
  }) as never)
  for (const u of ['first','bad','last']) await enqueueStudyTime('s-a', makeSlice(u))
  await flushOutbox()
  expect(saved.sort()).toEqual(['first','last'])
  expect(await listOutbox('s-a')).toHaveLength(0)
})

it('journals immediately but does not post time with every sentence', async () => {
  const { enqueueStudyTime, savePosition } = await import('./outbox')
  vi.useFakeTimers()
  try {
    const post = vi.spyOn(api,'POST').mockResolvedValue(acceptedSlice as never)
    vi.spyOn(api,'PUT').mockResolvedValue({ data: {}, response: new Response() } as never)
    for (let i=0;i<10;i++) {
      await enqueueStudyTime('s-a', makeSlice('one'))
      await savePosition('s-a','one',{ position: {}, timeSpentDeltaMs:0, completed:false, clientTs:new Date().toISOString() })
      await vi.advanceTimersByTimeAsync(2000)
    }
    expect(await listOutbox('s-a')).toHaveLength(10)
    expect(post).not.toHaveBeenCalled()
    for (let i=0;i<3;i++) {
      await enqueueStudyTime('s-a', makeSlice('one'))
      await vi.advanceTimersByTimeAsync(2000)
    }
    expect(post).toHaveBeenCalledTimes(1)
    await enqueueStudyTime('s-a', makeSlice('two'))
    await savePosition('s-a','two',{ position: {}, timeSpentDeltaMs:0, completed:true, clientTs:new Date().toISOString() })
    expect(post).toHaveBeenCalledTimes(2)
  } finally { vi.useRealTimers() }
})

it('does not spend the server clock budget halfway through a quiet card', async () => {
  const { enqueueStudyTime } = await import('./outbox')
  vi.useFakeTimers()
  try {
    const post = vi.spyOn(api,'POST').mockResolvedValue(acceptedSlice as never)
    await enqueueStudyTime('s-a', makeSlice('one'))
    await vi.advanceTimersByTimeAsync(15000)
    await enqueueStudyTime('s-a', makeSlice('one'))
    await vi.advanceTimersByTimeAsync(12000)
    expect(post).not.toHaveBeenCalled()
    await enqueueStudyTime('s-a', makeSlice('one'))
    await vi.advanceTimersByTimeAsync(10)
    expect(post).toHaveBeenCalledTimes(1)
  } finally { vi.useRealTimers() }
})

it('settles a forbidden reading once and continues to the next unit', async () => {
  const post = vi.spyOn(api, 'POST')
    .mockResolvedValueOnce({ error: { code: 'forbidden', message: '没有权限访问。' }, response: new Response(null, { status: 403 }) } as never)
    .mockResolvedValue({ data: undefined, response: new Response(null, { status: 204 }) } as never)
  await enqueueReading('first')
  await enqueueReading('next')
  await flushOutbox('s-a')
  expect(post).toHaveBeenCalledTimes(2)
  expect(await listOutbox('s-a')).toMatchObject([{ state: 'failed', code: 'forbidden' }])
})

it('pauses expired CSRF until sign-in instead of losing work or repeating the request', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValueOnce({
    error: { code: 'csrf_failed', message: '页面已过期。' }, response: new Response(null, { status: 403 }),
  } as never).mockResolvedValue({ data: undefined, response: new Response(null, { status: 204 }) } as never)
  await enqueueReading('expired')
  await flushOutbox()
  expect(post).toHaveBeenCalledOnce()
  expect(await listOutbox('s-a')).toMatchObject([{ state: 'pending' }])
  setStudent('s-a')
  await flushOutbox()
  expect(await listOutbox('s-a')).toHaveLength(0)
})
