import { useSession } from './session'
import { flushOutbox, importReadings, recoverWrites } from './outbox'

/**
 * Flush queued reading completions (backed by the unified IndexedDB outbox).
 */
export async function flushPendingReadings(): Promise<boolean> {
  const sid = useSession.getState().student?.id
  if (!sid) return false
  await recoverWrites(sid)
  await importReadings(sid)
  return flushOutbox(sid)
}
