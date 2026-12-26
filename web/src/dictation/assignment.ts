import { api, ApiFailure, call, type Schemas } from '../lib/api'
import { DEMO_ID, loadDemoDictation, type Assignment, type Sheet } from './practice'

export type Activity = Assignment | (Sheet & { status: 'practice' })

export async function fetchActivity(id: string): Promise<Activity> {
  if (id === DEMO_ID) return { ...(await loadDemoDictation()), status: 'practice' }
  return call(api.GET('/me/dictations/{id}', { params: { path: { id } } }))
}

export async function submitPhotos(id: string, photos: string[]): Promise<Assignment> {
  try {
    return await call(api.POST('/me/dictations/{id}/submit', { params: { path: { id } }, body: { photos } }))
  } catch (err) {
    // A prior POST may have succeeded even though its response never arrived.
    if (err instanceof ApiFailure && err.status === 409) {
      const current = await fetchActivity(id)
      if (current.status === 'submitted' || current.status === 'published') return current
    }
    throw err
  }
}

export async function submitSelfCheck(
  id: string,
  verdicts: Schemas['DictationVerdict'][],
): Promise<Assignment> {
  try {
    return await call(
      api.POST('/me/dictations/{id}/check', {
        params: { path: { id } },
        body: { verdicts },
      }),
    )
  } catch (err) {
    // If teacher took over marking mid-way (`409 teacher_marks`), rethrow so UI switches cleanly to PhotoStep.
    if (err instanceof ApiFailure && err.status === 409 && err.body?.code !== 'teacher_marks') {
      const current = await fetchActivity(id)
      if (current.status === 'published' || current.status === 'submitted') return current
    }
    throw err
  }
}
