import {
  effectiveMood,
  isSproutKind,
  leafImageUrl,
  sproutImageUrl,
  stageFromLeaves,
  writeGardenSnapshot,
  type Garden,
  type SproutKind,
  type SproutMood,
} from './sprout'

/** Shared watering animation duration (ms), matching work/vocab/watering/result.md. */
export const WATERING_DURATION_MS = 2250

export const WATERING_ASSETS = [
  '/art/sprouts/watering-can.webp',
  '/art/sprouts/water-drops-a.webp',
  '/art/sprouts/water-drops-b.webp',
  '/art/sprouts/wet-soil.webp',
  '/art/sprouts/wet-soil-pot.webp',
  '/art/sprouts/water-splash.webp',
  '/art/sprouts/leaf-runoff.webp',
  '/art/sprouts/water-sparkle.webp',
] as const

export interface WateringAnchor {
  soilX: number
  soilY: number
  soilPatch: { src: string; x: number; y: number; w: number } | null
  runoff?: { x: number; y: number }
  splashX: number
  splashY: number
  crownY: number
}

/**
 * Exact measured landing & soil/runoff anchors (% of the 1:1 square sprout frame)
 * from work/vocab/watering/result.md & preview.html:
 * - sprout1 (pot): stage 0 uses compact wet-soil.webp; stages 1-5 (100..1000) use U-shaped wet-soil-pot.webp
 * - sprout2 (meadow): ground wet-soil.webp below body
 * - sprout3 (leaf pod): NO soil patch at all; uses leaf-runoff.webp along leaf rim
 */
export function anchorForSprout(kind: SproutKind, stage: number): WateringAnchor {
  const s = Math.max(0, Math.min(5, Math.floor(stage)))
  if (kind === 'sprout1') {
    if (s === 0) {
      return {
        soilX: 57,
        soilY: 55,
        soilPatch: { src: '/art/sprouts/wet-soil.webp', x: 52, y: 55.5, w: 24 },
        splashX: 57,
        splashY: 55,
        crownY: 28,
      }
    }
    if (s >= 4) {
      return {
        soilX: 58,
        soilY: 63,
        soilPatch: { src: '/art/sprouts/wet-soil-pot.webp', x: 50, y: 63.0, w: 25 },
        splashX: 59,
        splashY: 63,
        crownY: 16,
      }
    }
    return {
      soilX: 58,
      soilY: 60.5,
      soilPatch: { src: '/art/sprouts/wet-soil-pot.webp', x: 50, y: 60.6, w: 28 },
      splashX: 59,
      splashY: 60.5,
      crownY: 22,
    }
  }

  if (kind === 'sprout2') {
    if (s === 0) {
      return {
        soilX: 58,
        soilY: 82,
        soilPatch: { src: '/art/sprouts/wet-soil.webp', x: 52, y: 84.5, w: 32 },
        splashX: 58,
        splashY: 82,
        crownY: 42,
      }
    }
    if (s >= 4) {
      return {
        soilX: 64,
        soilY: 82,
        soilPatch: { src: '/art/sprouts/wet-soil.webp', x: 56, y: 84.6, w: 32 },
        splashX: 64,
        splashY: 82,
        crownY: 16,
      }
    }
    return {
      soilX: 59,
      soilY: 82,
      soilPatch: { src: '/art/sprouts/wet-soil.webp', x: 52, y: 84.5, w: 34 },
      splashX: 59,
      splashY: 82,
      crownY: 24,
    }
  }

  // sprout3: leaf pod — NO soil patch, gentle sky-blue runoff on leaf rim
  if (s === 0) {
    return {
      soilX: 62,
      soilY: 70,
      soilPatch: null,
      runoff: { x: 54, y: 62 },
      splashX: 62,
      splashY: 70,
      crownY: 48,
    }
  }
  if (s >= 4) {
    return {
      soilX: 61,
      soilY: 70,
      soilPatch: null,
      runoff: { x: 53, y: 61 },
      splashX: 61,
      splashY: 70,
      crownY: 18,
    }
  }
  return {
    soilX: 62,
    soilY: 71,
    soilPatch: null,
    runoff: { x: 54, y: 63 },
    splashX: 62,
    splashY: 71,
    crownY: 30,
  }
}

/** Number of flying leaves shown during watering: 0 when no new words gained, capped at 3. */
export function visibleFlyingLeaves(gained: number): number {
  const n = Math.max(0, Math.floor(gained))
  return Math.min(3, n)
}

/** Exact newly gained words delta (never negative). */
export function computeGainedWords(
  prevLeaves: number | null | undefined,
  nextLeaves: number | null | undefined,
  offlineFallback = 0,
): number {
  if (typeof prevLeaves === 'number' && typeof nextLeaves === 'number') {
    return Math.max(0, Math.floor(nextLeaves - prevLeaves))
  }
  return Math.max(0, Math.floor(offlineFallback))
}

// ---------------------------------------------------------------- eager preload (~23 KB total)

let preloaded = false

export function preloadWateringAssets(kind?: SproutKind | null, stage?: number): void {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return
  const urls: string[] = preloaded ? [] : [...WATERING_ASSETS]
  preloaded = true
  if (kind) {
    urls.push(leafImageUrl(kind))
    if (typeof stage === 'number') {
      urls.push(sproutImageUrl(kind, stage, 'well'))
    }
  }
  for (const src of urls) {
    const img = new Image()
    img.decoding = 'async'
    img.src = src
  }
}

// ---------------------------------------------------------------- once-only play gating

const memoryPlayed = new Set<string>()
const MAX_STORED_KEYS = 80

function storageKey(studentId: string | undefined): string {
  return `vb.watering.played.${studentId ?? 'anon'}`
}

function readPlayedList(studentId: string | undefined): string[] {
  try {
    const raw = localStorage.getItem(storageKey(studentId))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * Claims a watering event ONCE for a finished part of learning.
 * Returns `true` the very first time `(studentId, eventKey)` is claimed;
 * returns `false` on reload, browser back, or repeated server answer.
 */
export function claimWateringOnce(studentId: string | undefined, eventKey: string): boolean {
  if (!eventKey) return false
  const fullKey = `${studentId ?? 'anon'}:${eventKey}`
  if (memoryPlayed.has(fullKey)) return false
  const list = readPlayedList(studentId)
  if (list.includes(eventKey)) {
    memoryPlayed.add(fullKey)
    return false
  }
  memoryPlayed.add(fullKey)
  try {
    const next = [...list, eventKey].slice(-MAX_STORED_KEYS)
    localStorage.setItem(storageKey(studentId), JSON.stringify(next))
  } catch {
    /* storage unavailable; memoryPlayed still prevents replay in session */
  }
  return true
}

/** Test helper to clear in-memory claimed keys between unit tests. */
export function resetWateringMemoryForTests(): void {
  memoryPlayed.clear()
  preloaded = false
}

export interface WateringRoutePayload {
  eventKey: string
  prevMood: SproutMood
  gained: number
}

function chinaTodayYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${g('year')}-${g('month')}-${g('day')}`
}

export function markRecoveredToday(studentId: string | undefined): void {
  if (!studentId) return
  try {
    localStorage.setItem(`vb.watering.recovered.${studentId}`, chinaTodayYmd())
  } catch {
    /* ignore */
  }
}

export function isRecoveredToday(studentId: string | undefined): boolean {
  if (!studentId) return false
  try {
    return localStorage.getItem(`vb.watering.recovered.${studentId}`) === chinaTodayYmd()
  } catch {
    return false
  }
}

/**
 * Syncs GardenSnapshot after an end-page watering plays so that:
 * 1. A wilted sprout is shown `well` when returning to Home (even offline).
 * 2. Home does NOT double-play watering for the part that already played on the completion screen.
 */
export function syncGardenAfterEndWatering(
  studentId: string | undefined,
  garden: Garden | null | undefined,
  _gained = 0,
): Garden | null {
  markRecoveredToday(studentId)
  if (!garden) return null
  const kind: SproutKind = isSproutKind(garden.sproutKind) ? garden.sproutKind : 'sprout2'
  const recoveredGarden: Garden = {
    ...garden,
    mood: 'well',
    drooping: false,
    leaves: garden.leaves,
  }
  writeGardenSnapshot(studentId, {
    leaves: recoveredGarden.leaves,
    stage: stageFromLeaves(recoveredGarden.leaves),
    mood: effectiveMood(recoveredGarden),
    sproutKind: kind,
  })
  return recoveredGarden
}

/**
 * Records that a part finished while offline or without an inline watering screen,
 * so PupilHomePage plays watering ONCE upon arrival (and never on normal visits).
 */
export function markPendingHomeWatering(
  studentId: string | undefined,
  payload: WateringRoutePayload,
): void {
  if (!studentId) return
  try {
    sessionStorage.setItem(`vb.watering.home.${studentId}`, JSON.stringify(payload))
  } catch {
    /* ignore */
  }
}

export function consumePendingHomeWatering(studentId: string | undefined): WateringRoutePayload | null {
  if (!studentId) return null
  try {
    const key = `vb.watering.home.${studentId}`
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    sessionStorage.removeItem(key)
    const parsed = JSON.parse(raw) as WateringRoutePayload
    if (!parsed || typeof parsed.eventKey !== 'string') return null
    return parsed
  } catch {
    return null
  }
}
