import { api, ApiFailure, call, type Schemas } from './api'
import { useSession } from './session'

/**
 * Graduation test (毕业测试, decisions.md #75) client helpers. Answers are uploaded one by one;
 * an answer that could not be sent (offline) waits in localStorage and is sent again, so a
 * reload resumes where the child was. The server's position is the truth.
 */

export type StudentBookTest = Schemas['StudentBookTest']
export type BookTestAnswerUpload = Schemas['BookTestAnswerUpload']

// A teacher assigns the same test ID to many children. Legacy unscoped queues
// have no verifiable owner and must not be uploaded under the next login.
const key = (testId: string) => `vb.booktest.pending.${testId}.${useSession.getState().student?.id}`
const fallback = new Map<string, BookTestAnswerUpload[]>()

export function loadPending(testId: string): BookTestAnswerUpload[] {
  return readPending(key(testId))
}

function readPending(storageKey: string): BookTestAnswerUpload[] {
  const pending = fallback.get(storageKey)
  if (pending) return [...pending]
  try {
    const raw = localStorage.getItem(storageKey)
    return raw ? (JSON.parse(raw) as BookTestAnswerUpload[]) : []
  } catch {
    return []
  }
}

function savePending(storageKey: string, items: BookTestAnswerUpload[]) {
  try {
    if (items.length) localStorage.setItem(storageKey, JSON.stringify(items))
    else localStorage.removeItem(storageKey)
    fallback.delete(storageKey)
  } catch {
    fallback.set(storageKey, items)
  }
}

export function getBookTest(testId: string): Promise<StudentBookTest> {
  return call(api.GET('/me/book-tests/{testId}', { params: { path: { testId } } }))
}

/**
 * Queue an answer and try to send everything queued. Returns the server position when the
 * upload went through, or null when it is still pending (offline / server error).
 */
export async function sendAnswer(testId: string, answer: BookTestAnswerUpload | null, timeSpentDeltaMs = 0): Promise<number | null> {
  const storageKey = key(testId)
  const queue = readPending(storageKey)
  if (answer && !queue.some((a) => a.wordId === answer.wordId)) queue.push(answer)
  if (queue.length === 0) return null
  savePending(storageKey, queue)
  // The child can submit another answer or sign out while this batch is in flight.
  const removeBatch = () => {
    const sent = new Set(queue.map((a) => a.id))
    savePending(storageKey, readPending(storageKey).filter((a) => !sent.has(a.id)))
  }
  try {
    const r = await call(
      api.POST('/me/book-tests/{testId}/answers', {
        params: { path: { testId } },
        body: { answers: queue, timeSpentDeltaMs: Math.max(0, Math.round(timeSpentDeltaMs)) },
      }),
    )
    removeBatch()
    return r.position
  } catch (e) {
    // the server refused the batch for good (test already handed in, word not in the test):
    // retrying would never succeed
    if (e instanceof ApiFailure && (e.status === 400 || e.status === 404 || e.status === 409)) removeBatch()
    return null
  }
}

export function completeBookTest(testId: string): Promise<StudentBookTest> {
  return call(api.POST('/me/book-tests/{testId}/complete', { params: { path: { testId } } }))
}
