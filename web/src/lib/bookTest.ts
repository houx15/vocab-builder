import { api, ApiFailure, call, type Schemas } from './api'

/**
 * Graduation test (毕业测试, decisions.md #75) client helpers. Answers are uploaded one by one;
 * an answer that could not be sent (offline) waits in localStorage and is sent again, so a
 * reload resumes where the child was. The server's position is the truth.
 */

export type StudentBookTest = Schemas['StudentBookTest']
export type BookTestAnswerUpload = Schemas['BookTestAnswerUpload']

const key = (testId: string) => `vb.booktest.pending.${testId}`

export function loadPending(testId: string): BookTestAnswerUpload[] {
  try {
    const raw = localStorage.getItem(key(testId))
    return raw ? (JSON.parse(raw) as BookTestAnswerUpload[]) : []
  } catch {
    return []
  }
}

function savePending(testId: string, items: BookTestAnswerUpload[]) {
  try {
    if (items.length) localStorage.setItem(key(testId), JSON.stringify(items))
    else localStorage.removeItem(key(testId))
  } catch {
    /* storage unavailable: the answer is still in memory for this visit */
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
  const queue = loadPending(testId)
  if (answer && !queue.some((a) => a.wordId === answer.wordId)) queue.push(answer)
  savePending(testId, queue)
  if (queue.length === 0) return null
  try {
    const r = await call(
      api.POST('/me/book-tests/{testId}/answers', {
        params: { path: { testId } },
        body: { answers: queue, timeSpentDeltaMs: Math.max(0, Math.round(timeSpentDeltaMs)) },
      }),
    )
    savePending(testId, [])
    return r.position
  } catch (e) {
    // the server refused the batch for good (test already handed in, word not in the test):
    // retrying would never succeed
    if (e instanceof ApiFailure && (e.status === 400 || e.status === 404 || e.status === 409)) savePending(testId, [])
    return null
  }
}

export function completeBookTest(testId: string): Promise<StudentBookTest> {
  return call(api.POST('/me/book-tests/{testId}/complete', { params: { path: { testId } } }))
}
