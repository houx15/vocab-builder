import { api, ApiFailure, call } from '../lib/api'
import { DEMO_ID, loadDemoDictation, type Assignment, type Sheet } from './practice'

export type Activity = Assignment | (Sheet & { status: 'practice' })

export async function fetchActivity(id: string): Promise<Activity> {
  if (id === DEMO_ID) return { ...await loadDemoDictation(), status: 'practice' }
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
