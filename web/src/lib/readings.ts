import { enqueueReading, flushOutbox } from './outbox'

/**
 * Flush queued reading completions (backed by the unified IndexedDB outbox).
 */
export function flushPendingReadings(): Promise<boolean> {
  return flushOutbox()
}

/**
 * Record a completed unit point-and-read via the unified outbox.
 * Returns true ONLY once the server has confirmed 2xx (never drops on 401 or concurrent writes).
 */
export function recordReading(unitId: string): Promise<boolean> {
  return enqueueReading(unitId)
}
