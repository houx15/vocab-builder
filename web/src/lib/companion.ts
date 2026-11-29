import { create } from 'zustand'
import { useSession } from './session'

/**
 * The child's learning companion (the mascot). Three characters, each drawn in the same
 * eight moods at /art/mascots/<id>/<mood>.webp. The choice is per child and kept on this
 * device (scoped by student id, since tablets are shared); before a child picks, and on
 * the teacher side, the default is peach.
 */
export type CompanionId = 'peach' | 'puff' | 'dew'

export const COMPANIONS: { id: CompanionId; name: string; blurb: string }[] = [
  { id: 'peach', name: '桃桃', blurb: '软软的蜜桃麻薯' },
  { id: 'puff', name: '绒绒', blurb: '毛茸茸的奶油团' },
  { id: 'dew', name: '露露', blurb: '亮晶晶的小水滴' },
]
export const DEFAULT_COMPANION: CompanionId = 'peach'

const isCompanion = (v: unknown): v is CompanionId => COMPANIONS.some((c) => c.id === v)
const key = (studentId: string) => `vb.companion.${studentId}`

/** Bumped on every change so components re-read storage. */
const useVersion = create<{ v: number }>(() => ({ v: 0 }))

export function chosenCompanion(studentId: string | undefined): CompanionId | null {
  if (!studentId) return null
  try {
    const v = localStorage.getItem(key(studentId))
    return isCompanion(v) ? v : null
  } catch {
    return null
  }
}

export function chooseCompanion(studentId: string, id: CompanionId) {
  try {
    localStorage.setItem(key(studentId), id)
  } catch {
    /* storage unavailable: the choice lasts for this page only */
    memory.set(studentId, id)
  }
  useVersion.setState((s) => ({ v: s.v + 1 }))
}
const memory = new Map<string, CompanionId>()

/** The current child's companion (default peach). */
export function useCompanion(): CompanionId {
  const studentId = useSession((s) => s.student?.id)
  useVersion((s) => s.v)
  return chosenCompanion(studentId) ?? (studentId ? memory.get(studentId) : undefined) ?? DEFAULT_COMPANION
}

export const companionName = (id: CompanionId) => COMPANIONS.find((c) => c.id === id)!.name
