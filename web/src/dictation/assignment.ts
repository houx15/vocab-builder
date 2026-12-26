import { api, call } from '../lib/api'
import { DEMO_ID, loadDemoDictation, type Assignment, type Sheet } from './practice'

export type Activity = Assignment | (Sheet & { status: 'practice' })

export async function fetchActivity(id: string): Promise<Activity> {
  if (id === DEMO_ID) return { ...(await loadDemoDictation()), status: 'practice' }
  return call(api.GET('/me/dictations/{id}', { params: { path: { id } } }))
}
