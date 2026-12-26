import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from './api'
import { enqueueReading, flushOutbox, hasVolatileWork, listOutbox, queuePaper, resetOutboxForTests } from './outbox'
import { useSession } from './session'

const disk = vi.hoisted(() => {
  const full = () => { throw new DOMException('full', 'QuotaExceededError') }
  const store = { get: async () => undefined, delete: async () => {}, put: full }
  return {
    objectStoreNames: { contains: () => true },
    put: full, getAll: vi.fn(async () => []),
    transaction: () => ({ objectStore: () => store, done: Promise.resolve() }),
  }
})
vi.mock('idb', () => ({ openDB: async () => disk }))
const initial = useSession.getState()

beforeEach(() => {
  vi.stubGlobal('indexedDB', {})
  useSession.setState({
    student: { id: 'p', displayName: '试用甲', studentNumber: '001', userType: 'student' },
    loadHome: async () => null, loadGarden: async () => null,
  })
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await resetOutboxForTests()
  useSession.setState(initial)
  localStorage.clear()
})

it('settles a refused memory entry and sends the next even when storing its notice fails', async () => {
  const post = vi.spyOn(api, 'POST').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ error: { code: 'already_published', message: '这份已经交过了，用的是先交的那份' }, response: new Response(null, { status: 409 }) })
    .mockResolvedValue({ response: new Response(null, { status: 204 }) } as never)
  await queuePaper('p', 'd', { kind: 'dictation_check', verdicts: [] })
  expect(await enqueueReading('u')).toBe(true)
  expect(await listOutbox('p')).toMatchObject([{ kind: 'notice', error: '这份已经交过了，用的是先交的那份' }])
  expect(hasVolatileWork('p')).toBe(false)
  await flushOutbox()
  expect(post).toHaveBeenCalledTimes(3)
})

it('tells the child about an unreadable photo and continues without resending it', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ response: new Response(null, { status: 204 }) } as never)
  const result = await queuePaper('p', 'd', { kind: 'dictation_photos', photos: [new Blob([])] })
  expect(result.error?.message).toContain('照片')
  expect(await enqueueReading('u')).toBe(true)
  expect(await listOutbox('p')).toMatchObject([{ kind: 'notice', code: 'unreadable_photo' }])
  expect(post).toHaveBeenCalledTimes(1)
})

it('still sends memory entries when opening a read transaction throws synchronously', async () => {
  disk.getAll.mockImplementationOnce(() => { throw new DOMException('closed', 'InvalidStateError') })
  vi.spyOn(api, 'POST').mockResolvedValue({ response: new Response(null, { status: 204 }) } as never)
  expect(await enqueueReading('u')).toBe(true)
})
