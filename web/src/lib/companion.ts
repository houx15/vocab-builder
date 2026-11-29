import { create } from 'zustand'
import { api } from './api'
import { useSession } from './session'

/**
 * The child's learning companion (the mascot). Three characters, each drawn in the same
 * eight moods. The choice is per child: saved on the server (so it follows the child to
 * another device, decisions.md #67) and on this device (scoped by student id, since tablets
 * are shared; also works offline). Before a child picks, and on the teacher side, the
 * default is peach.
 */
export type CompanionId = 'peach' | 'puff' | 'dew'

export const COMPANIONS: { id: CompanionId; name: string; blurb: string }[] = [
  { id: 'peach', name: '桃桃', blurb: '软软的蜜桃麻薯' },
  { id: 'puff', name: '绒绒', blurb: '毛茸茸的奶油团' },
  { id: 'dew', name: '露露', blurb: '亮晶晶的海玻璃' },
]
export const DEFAULT_COMPANION: CompanionId = 'peach'

const isCompanion = (v: unknown): v is CompanionId => COMPANIONS.some((c) => c.id === v)
const key = (studentId: string) => `vb.companion.${studentId}`

/** Bumped on every change so components re-read storage. */
const useVersion = create<{ v: number }>(() => ({ v: 0 }))

/** The server's copy, from GET /auth/me (only for the logged-in child). */
function serverChoice(studentId: string): CompanionId | null {
  const st = useSession.getState().student
  return st?.id === studentId && isCompanion(st.companion) ? st.companion : null
}

export function chosenCompanion(studentId: string | undefined): CompanionId | null {
  if (!studentId) return null
  try {
    const v = localStorage.getItem(key(studentId))
    if (isCompanion(v)) return v
  } catch {
    /* storage unavailable */
  }
  return memory.get(studentId) ?? serverChoice(studentId)
}

export function chooseCompanion(studentId: string, id: CompanionId) {
  try {
    localStorage.setItem(key(studentId), id)
  } catch {
    /* storage unavailable: the choice lasts for this page only */
    memory.set(studentId, id)
  }
  useVersion.setState((s) => ({ v: s.v + 1 }))
  // keep the server in step (best effort: offline, the device copy is used until next time)
  if (useSession.getState().student?.id === studentId) {
    void api.PUT('/me/companion', { body: { companion: id } }).catch(() => undefined)
  }
}
const memory = new Map<string, CompanionId>()

/** The current child's companion (default peach). */
export function useCompanion(): CompanionId {
  const studentId = useSession((s) => s.student?.id)
  useVersion((s) => s.v)
  useSession((s) => s.student?.companion)
  return chosenCompanion(studentId) ?? DEFAULT_COMPANION
}

export const companionName = (id: CompanionId) => COMPANIONS.find((c) => c.id === id)!.name
