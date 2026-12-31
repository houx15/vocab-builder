import { afterEach, expect, it, vi } from 'vitest'
import { enqueueAttempt, flushAttempts, onWordStates, pendingCount, setAttemptOwner } from './attempts'
import { uploadRecording } from './recordings'
import { useSession, type CurrentUser } from './session'

const post = vi.hoisted(() => vi.fn())
const db = vi.hoisted(() => ({ getAll: vi.fn(async () => []), put: vi.fn(), transaction: vi.fn() }))
vi.mock('idb', () => ({ openDB: async () => db }))
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), api: { POST: post } }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  setAttemptOwner(null)
  useSession.setState({ student: null })
})

it('flushes attempts from memory when IndexedDB still reads but refuses writes', async () => {
  vi.stubGlobal('indexedDB', {})
  db.put.mockRejectedValue(new Error('quota'))
  setAttemptOwner('a')
  await enqueueAttempt({ id: '1', unitId: 'u', activity: 'S1_view', context: 'learn', correct: true, hintsUsed: 0, clientTs: '2026-12-12T10:15:01Z' })
  expect(await pendingCount()).toBe(1)
  setAttemptOwner('b')
  expect(await pendingCount()).toBe(0)
  setAttemptOwner('a')
  const update = vi.fn()
  const off = onWordStates(update)
  post.mockImplementationOnce(async () => {
    setAttemptOwner('b')
    return { response: new Response(), data: { acceptedIds: ['1'], duplicateIds: [], rejected: [], wordStates: [{ wordId: 'w' }] } }
  })
  await flushAttempts()
  expect(post).toHaveBeenCalledOnce()
  expect(update).not.toHaveBeenCalled()
  off()
  setAttemptOwner('a')
  expect(await pendingCount()).toBe(0)
})

it('retries an offline recording only when its owner is active', async () => {
  post.mockRejectedValue(new Error('offline'))
  const login = (id: string) => useSession.setState({ student: { id } as CurrentUser })
  login('a')
  await new Promise(resolve => setTimeout(resolve, 0))
  await uploadRecording(new Blob(['sample'], { type: 'audio/mp4' }), { unitId: 'u', sentenceId: 's', textId: 't', activity: 'T3_readalong' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  login('b')
  window.dispatchEvent(new Event('online'))
  expect(post).toHaveBeenCalledOnce()
  login('a')
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(post.mock.calls[1][1].body.recordingId).toBe(post.mock.calls[0][1].body.recordingId)
})

it('registers a lost PUT response without uploading the same bytes twice', async () => {
  const { retryRecordings } = await import('./recordings')
  const put = vi.fn().mockRejectedValueOnce(new Error('lost response'))
  vi.stubGlobal('fetch', put)
  post.mockResolvedValueOnce({ response: new Response(), data: {
    storageKey: 'object', uploadUrl: '/test', method: 'PUT', headers: {},
  } }).mockResolvedValueOnce({ response: new Response(), data: {} })
  useSession.setState({ student: { id: 'other' } as CurrentUser })
  await retryRecordings()
  await uploadRecording(new Blob(['sample'], { type: 'audio/mp4' }), { unitId: 'u', sentenceId: 's', textId: 't', activity: 'T3_readalong' })
  await retryRecordings()
  await retryRecordings()
  expect(put).toHaveBeenCalledOnce()
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[1][1].body.storageKey).toBe('object')
})
