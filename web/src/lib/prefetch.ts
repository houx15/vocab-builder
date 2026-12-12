/**
 * Content loading and the offline cache (spec 10.11 / 10.12, decisions.md #67).
 *
 * Content files live in object storage; /content/<path> on the API checks the session and
 * redirects to a short-lived signed URL. Everything is cached under the canonical
 * /content/<path> (never the signed URL), in the same Cache Storage the service worker
 * reads ('vb-content'), so audio and pictures work offline.
 *
 *  - warm(): fetch URLs (a few at a time) and store them; already-cached ones are skipped.
 *  - assetTiers(): what to load before a unit starts (the group or text where the child
 *    resumes) and what can follow in the background.
 *  - touchUnit() / enforceCacheLimit(): units are cached whole; when the cache grows past
 *    OFFLINE_CACHE_BYTES the least recently used units are dropped, except protected ones
 *    (current, assigned, words due for review). Shared files (phoneme sounds) are kept.
 */
import { api, call } from './api'
import { assetUrl, loadPack, withOfflineCache, type Pack } from './content'
import { useSession } from './session'

export const CONTENT_CACHE = 'vb-content'
export const OFFLINE_CACHE_BYTES = 200 * 1024 * 1024
const CONCURRENCY = 4
const USAGE_KEY = 'vb.offline.units' // { [unitDir]: lastUsedMs }

const hasCaches = () => typeof caches !== 'undefined'

async function fetchAndStore(cache: Cache | null, url: string): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { credentials: 'same-origin' })
      if (res.ok) {
        // store under the canonical /content/ URL, not the signed URL it redirected to
        if (cache) await cache.put(url, res.clone())
        await res.arrayBuffer()
        return true
      }
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) return false
    } catch {
      /* network: retry */
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt))
  }
  return false
}

/** Make sure these URLs are in the offline cache. Never rejects: a missing file must not block the child. */
export async function warm(urls: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
  const list = [...new Set(urls)]
  const cache = hasCaches() ? await caches.open(CONTENT_CACHE).catch(() => null) : null
  let done = 0
  let next = 0
  const report = () => onProgress?.(done, list.length)
  report()
  const worker = async () => {
    while (next < list.length) {
      const url = list[next++]
      const hit = cache ? await cache.match(url).catch(() => undefined) : undefined
      if (!hit) await fetchAndStore(cache, url)
      done++
      report()
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker))
}

type StepLike = { k: string; w?: string; g?: number; t?: string }

function wordAssets(pack: Pack, ids: Set<string>): string[] {
  const out: string[] = []
  for (const w of pack.words)
    if (ids.has(w.id)) {
      out.push(assetUrl(w.audio))
      if (w.image) out.push(assetUrl(w.image))
      for (const c of w.readingChunks) if (c.audio) out.push(assetUrl(c.audio))
      for (const form of w.formPronunciations ?? []) out.push(assetUrl(form.audio))
      for (const p of w.wordParts) {
        out.push(assetUrl(p.audio))
        if (p.image) out.push(assetUrl(p.image))
      }
      if (w.example) out.push(assetUrl(w.example.audio))
    }
  return out
}

function textAssets(pack: Pack, textId?: string): string[] {
  const out: string[] = []
  for (const t of pack.texts)
    if (!textId || t.id === textId)
      for (const s of t.sentences) {
        out.push(assetUrl(s.audio))
        for (const sub of s.keyExplanation?.substitutions ?? []) out.push(assetUrl(sub.audio))
      }
  return out
}

/**
 * [first, rest]: `first` must be ready before the unit opens (the group — or text — the child
 * resumes in, plus the phoneme sounds); `rest` is loaded in the background, words before texts.
 */
export function assetTiers(pack: Pack, groups: { id: string }[][], step: StepLike | undefined): [string[], string[]] {
  const phonemes = [...Object.values(pack.phonemeAudio), ...Object.values(pack.letterAudio)].map(assetUrl)
  let first: string[]
  if (step?.t) first = textAssets(pack, step.t)
  else {
    const gi = step?.g ?? groups.findIndex((g) => g.some((w) => w.id === step?.w))
    const group = groups[Math.max(0, gi)] ?? []
    first = wordAssets(pack, new Set(group.map((w) => w.id)))
  }
  first = [...first, ...phonemes]
  const all = [...wordAssets(pack, new Set(pack.words.map((w) => w.id))), ...textAssets(pack)]
  const seen = new Set(first)
  return [first, all.filter((u) => !seen.has(u))]
}

// ---------------------------------------------------------------- per-unit LRU

const unitDirOf = (url: string) => {
  const m = /^\/content\/([^/]+\/[^/]+)\//.exec(new URL(url, location.origin).pathname)
  return m && !m[1].startsWith('shared/') ? m[1] : null
}

function readUsage(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(USAGE_KEY) ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
}

/** Mark a unit (by its pack's directory, e.g. "pep-test/pep-test-g3a-u1") as just used. */
export function touchUnit(pack: Pack) {
  const dir = unitDirOf(assetUrl(pack.words[0]?.audio ?? ''))
  if (!dir) return
  try {
    const u = readUsage()
    u[dir] = Date.now()
    localStorage.setItem(USAGE_KEY, JSON.stringify(u))
  } catch {
    /* storage unavailable */
  }
}

/** The directory of a unit id inside content, as used by touchUnit (textbook/unitId). */
export const unitDir = (textbookId: string, unitId: string) => `${textbookId}/${unitId}`

/**
 * Drop least-recently-used units until the origin's storage is under `limit`.
 * `protect` holds unit directories that must stay (current, assigned, due for review).
 */
export async function enforceCacheLimit(protect: Set<string>, limit = OFFLINE_CACHE_BYTES): Promise<string[]> {
  if (!hasCaches() || !navigator.storage?.estimate) return []
  const cache = await caches.open(CONTENT_CACHE)
  const keys = await cache.keys()
  const byUnit = new Map<string, Request[]>()
  for (const k of keys) {
    const dir = unitDirOf(k.url)
    if (dir) byUnit.set(dir, [...(byUnit.get(dir) ?? []), k])
  }
  const usage = readUsage()
  const candidates = [...byUnit.keys()].filter((d) => !protect.has(d)).sort((a, b) => (usage[a] ?? 0) - (usage[b] ?? 0))
  const dropped: string[] = []
  for (const dir of candidates) {
    const { usage: used = 0 } = await navigator.storage.estimate()
    if (used <= limit) break
    await Promise.all(byUnit.get(dir)!.map((k) => cache.delete(k)))
    delete usage[dir]
    dropped.push(dir)
  }
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify(usage))
  } catch {
    /* ignore */
  }
  return dropped
}

const reviewUnitsKey = (studentId: string) => `vb.offline.reviewUnits.${studentId}`

/** Both lists are needed to start a review offline. Never share them across children. */
export function loadReviewLists(studentId: string) {
  return Promise.all([
    withOfflineCache(`review.today.${studentId}`, () => call(api.GET('/me/review/today'))),
    withOfflineCache(`relearn.${studentId}`, () => call(api.GET('/me/relearn'))),
  ])
}

/** Units that must stay cached: the current one, assigned ones and those with words due for review. */
export function protectedUnitDirs(textbookId: string, currentUnitId?: string): Set<string> {
  const out = new Set<string>()
  if (currentUnitId) out.add(unitDir(textbookId, currentUnitId))
  for (const a of useSession.getState().home?.assignments ?? []) out.add(unitDir(textbookId, a.unitId))
  try {
    const studentId = useSession.getState().student?.id
    if (!studentId) return out
    for (const u of JSON.parse(localStorage.getItem(reviewUnitsKey(studentId)) ?? '[]') as string[]) out.add(unitDir(textbookId, u))
  } catch {
    /* ignore */
  }
  return out
}

let reviewPrefetchedOn = ''

/**
 * Once a day (on home): load the packs of units with words due for review and those words'
 * audio and pictures, so review works offline and without waiting.
 */
export async function prefetchReview(): Promise<void> {
  const studentId = useSession.getState().student?.id
  if (!studentId) return
  const today = studentId + new Date().toDateString()
  if (reviewPrefetchedOn === today) return
  reviewPrefetchedOn = today
  try {
    const [review, relearn] = await loadReviewLists(studentId)
    const items = [...review.items, ...relearn.items]
    const units = [...new Set(items.map((i) => i.unitId))]
    try {
      localStorage.setItem(reviewUnitsKey(studentId), JSON.stringify(units))
    } catch {
      /* ignore */
    }
    const due = new Set(items.map((i) => i.wordId))
    for (const u of units) {
      if (studentId !== useSession.getState().student?.id) return
      const pack = await loadPack(u).catch(() => null)
      if (pack) await warm(wordAssets(pack, due))
    }
  } catch {
    reviewPrefetchedOn = '' // try again next time home opens
  }
}
