import type { Schemas } from './api'

export type Garden = Schemas['Garden']
export type SproutKind = 'sprout1' | 'sprout2' | 'sprout3'
export type SproutMood = 'well' | 'thirsty' | 'wilting'
export type LessonPose = 'glad' | 'think' | 'comfort'

export const STAGE_THRESHOLDS = [0, 100, 300, 500, 800, 1000] as const

export interface SproutInfo {
  id: SproutKind
  prefix: 's1' | 's2' | 's3'
  name: string
  blurb: string
  stageNames: readonly [string, string, string, string, string, string]
}

export const SPROUTS: readonly SproutInfo[] = [
  {
    id: 'sprout1',
    prefix: 's1',
    name: '小陶盆芽',
    blurb: '住在暖暖的小陶盆里',
    stageNames: ['初露小种', '素陶双叶', '绕盆铃兰苞', '抽枝小花盆', '青瓷花果盆', '树冠小花园'],
  },
  {
    id: 'sprout2',
    prefix: 's2',
    name: '草地小芽',
    blurb: '扎根在柔柔的草地上',
    stageNames: ['草地小种', '双叶小芽', '抽枝小白花', '绿冠初长', '小鸟圆树冠', '满树星花冠'],
  },
  {
    id: 'sprout3',
    prefix: 's3',
    name: '叶荚小芽',
    blurb: '躲在书页叶荚里探头',
    stageNames: ['叶荚小种', '书页双叶荚', '双蔓初花', '叶伞小花', '花环瓢虫伴', '森屋小灯荚'],
  },
] as const

export function isSproutKind(v: string | null | undefined): v is SproutKind {
  return v === 'sprout1' || v === 'sprout2' || v === 'sprout3'
}

export function sproutInfo(kind: SproutKind | null | undefined): SproutInfo {
  return SPROUTS.find((s) => s.id === kind) ?? SPROUTS[1]
}

/**
 * The form shown ALWAYS matches the actual leaf count (0, 100, 300, 500, 800, 1000).
 */
export function stageFromLeaves(leaves: number): number {
  const n = Math.max(0, Math.floor(leaves))
  for (let i = STAGE_THRESHOLDS.length - 1; i >= 0; i--) {
    if (n >= STAGE_THRESHOLDS[i]) return i
  }
  return 0
}

/**
 * Resolve visual mood from server garden state:
 * A brand-new account (days === 0 && !lastDay) is thirsty at most, never crying/wilting
 * before the child has learned once.
 */
export function effectiveMood(
  garden: Pick<Garden, 'mood' | 'days' | 'lastDay' | 'drooping'> | null | undefined,
): SproutMood {
  if (!garden) return 'well'
  const raw = garden.mood === 'wilting' || garden.drooping ? 'wilting' : garden.mood === 'thirsty' ? 'thirsty' : 'well'
  const brandNew = (garden.days ?? 0) === 0 && !garden.lastDay
  if (brandNew && raw === 'wilting') return 'thirsty'
  return raw
}

export function sproutImageUrl(kind: SproutKind | null | undefined, stage: number, mood: SproutMood = 'well'): string {
  const info = sproutInfo(kind)
  const clamped = Math.max(0, Math.min(STAGE_THRESHOLDS.length - 1, Math.floor(stage)))
  return `/art/sprouts/${info.prefix}-${STAGE_THRESHOLDS[clamped]}-${mood}.webp`
}

export function lessonPoseUrl(kind: SproutKind | null | undefined, pose: LessonPose): string {
  const info = sproutInfo(kind)
  return `/art/sprouts/${info.prefix}-${pose}.webp`
}

export function leafImageUrl(kind: SproutKind | null | undefined): string {
  const info = sproutInfo(kind)
  return `/art/sprouts/leaf-${info.id}.webp`
}

export function nextStageInfo(leaves: number): {
  stage: number
  threshold: number
  nextThreshold: number | null
  remaining: number
  progress: number
} {
  const n = Math.max(0, Math.floor(leaves))
  const stage = stageFromLeaves(n)
  const threshold = STAGE_THRESHOLDS[stage]
  const nextThreshold = stage + 1 < STAGE_THRESHOLDS.length ? STAGE_THRESHOLDS[stage + 1] : null
  if (nextThreshold === null) {
    return { stage, threshold, nextThreshold: null, remaining: 0, progress: 1 }
  }
  const span = Math.max(1, nextThreshold - threshold)
  const remaining = Math.max(0, nextThreshold - n)
  const progress = Math.max(0, Math.min(1, (n - threshold) / span))
  return { stage, threshold, nextThreshold, remaining, progress }
}

export function moodSubtitle(kind: SproutKind, stage: number, mood: SproutMood, leaves: number): { title: string; sub: string } {
  const stageName = sproutInfo(kind).stageNames[Math.max(0, Math.min(5, stage))]
  const next = nextStageInfo(leaves)
  if (mood === 'wilting') {
    return {
      title: `${stageName} · 垂头想你了`,
      sub: '叶片一片都没少，学完一课就重新抬头',
    }
  }
  if (mood === 'thirsty') {
    return {
      title: `${stageName} · 有点渴了`,
      sub: '今天学完一课就能喝饱水',
    }
  }
  return {
    title: `${stageName} · 精神满满`,
    sub: next.nextThreshold !== null ? `距 ${next.nextThreshold} 词新形态还差 ${next.remaining} 片` : '已长成最灿烂的模样',
  }
}

// ---------------------------------------------------------------- local seen-state (for once-only living moments)

export interface GardenSnapshot {
  leaves: number
  stage: number
  mood: SproutMood
  sproutKind: SproutKind | null
}

export function readGardenSnapshot(studentId: string | undefined): GardenSnapshot | null {
  if (!studentId) return null
  try {
    const raw = localStorage.getItem(`vb.garden.seen.${studentId}`)
    return raw ? (JSON.parse(raw) as GardenSnapshot) : null
  } catch {
    return null
  }
}

export function writeGardenSnapshot(studentId: string | undefined, snap: GardenSnapshot): void {
  if (!studentId) return
  try {
    localStorage.setItem(`vb.garden.seen.${studentId}`, JSON.stringify(snap))
  } catch {
    /* ignore */
  }
}

export function markJustPlanted(studentId: string | undefined): void {
  if (!studentId) return
  try {
    sessionStorage.setItem(`vb.garden.planted.${studentId}`, '1')
  } catch {
    /* ignore */
  }
}

export function consumeJustPlanted(studentId: string | undefined): boolean {
  if (!studentId) return false
  try {
    const k = `vb.garden.planted.${studentId}`
    if (sessionStorage.getItem(k) === '1') {
      sessionStorage.removeItem(k)
      return true
    }
  } catch {
    /* ignore */
  }
  return false
}
