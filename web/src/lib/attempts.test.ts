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

it('silently settles a full recording store and keeps the rest of the outbox moving', async () => {
  const { retryRecordings } = await import('./recordings')
  const { listOutbox } = await import('./outbox')
  const id = 'quota'
  useSession.setState({ student: { id } as CurrentUser })
  await retryRecordings()
  post.mockResolvedValue({ response: new Response(null, {status:413}), error: {code:'recording_capacity'} })
  const meta = { unitId:'u', sentenceId:'s', textId:'t', activity:'T3_readalong' as const }
  await uploadRecording(new Blob(['sample'], { type:'audio/mp4' }), meta)
  await retryRecordings()
  expect(post).toHaveBeenCalledOnce()
  expect(await listOutbox(id,true)).toHaveLength(0)
  expect(await listOutbox(id)).toHaveLength(0)
})

it('a refused binary PUT is terminal even if its reservation was previously issued', async () => {
  const { retryRecordings } = await import('./recordings')
  const { listOutbox } = await import('./outbox')
  const id = 'full-put'
  useSession.setState({ student: { id } as CurrentUser })
  await retryRecordings()
  post.mockResolvedValue({ response: new Response(), data: {storageKey:'key',uploadUrl:'/test',method:'PUT'} })
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(null,{status:413})))
  await uploadRecording(new Blob(['sample'], {type:'audio/mp4'}), {unitId:'u',textId:'t',sentenceId:'s',activity:'T3_readalong'})
  expect(await listOutbox(id,true)).toHaveLength(0)
  await retryRecordings()
  expect(post).toHaveBeenCalledOnce()
})

it('bounds pending audio while offline and keeps the latest take for a sentence', async () => {
  const { retryRecordings } = await import('./recordings')
  const { listOutbox } = await import('./outbox')
  const id = 'offline-cap'
  useSession.setState({ student: { id } as CurrentUser })
  await retryRecordings()
  post.mockRejectedValue(new Error('offline'))
  const sample=new Blob([new Uint8Array(1024*1024)],{type:'audio/mp4'})
  for (let i=0;i<20;i++) await uploadRecording(sample,{unitId:'u',textId:'t',sentenceId:String(i),activity:'T3_readalong'})
  expect((await listOutbox(id,true)).length).toBeLessThanOrEqual(16)
  await uploadRecording(new Blob(['new'],{type:'audio/mp4'}),{unitId:'u',textId:'t',sentenceId:'19',activity:'T3_readalong'})
  const same=(await listOutbox(id,true)).filter(e=>e.kind==='recording' && e.meta.sentenceId==='19')
  expect(same).toHaveLength(1)
  expect(same[0]).toMatchObject({blob:{size:3}})
})
