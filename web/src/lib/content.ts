import { ContentPackSchema, type ContentIndex, type ContentPack } from '../gen/content.zod'
import { api, ApiFailure, call } from './api'

/** Last good API response, for offline use (spec 10.12). */
export async function withOfflineCache<T>(key: string, load: () => Promise<T>): Promise<T> {
  try {
    const v = await load()
    try {
      localStorage.setItem('vb.cache.' + key, JSON.stringify(v))
    } catch {
      /* storage full / unavailable */
    }
    return v
  } catch (e) {
    if (e instanceof ApiFailure && e.status === 0) {
      try {
        const hit = localStorage.getItem('vb.cache.' + key)
        if (hit) return JSON.parse(hit) as T
      } catch {
        /* ignore */
      }
    }
    throw e
  }
}

export type Pack = ContentPack
export type Word = Pack['words'][number]
export type Block = Word['phonics'][number]
export type BlockType = Block['type']
export type Text = Pack['texts'][number]
export type Sentence = Text['sentences'][number]

// Content files are served by the API server under /content/ to logged-in users only
// (decisions.md #39). Pack asset paths are relative to this base.
const CONTENT_BASE = '/content/'

export const assetUrl = (path: string) => CONTENT_BASE + path

let contentOwner = 'teacher'
const packCache = new Map<string, Pack>()
const indexCache = new Map<string, Promise<ContentIndex>>()

/**
 * Unit catalog of the student's textbook (for teachers: `textbookId`, or the default textbook),
 * flattened into the ContentIndex shape the UI already uses. Units are in book order.
 */
export function loadIndex(textbookId?: string): Promise<ContentIndex> {
  const key = textbookId ?? 'me'
  let hit = indexCache.get(key)
  if (!hit) {
    hit = withOfflineCache(`units.${contentOwner}.${key}`, () => call(api.GET('/content/units', { params: { query: textbookId ? { textbookId } : {} } }))).then((cat) => ({
      schemaVersion: '1.0' as const,
      textbook: cat.textbook,
      units: cat.books.flatMap((b) =>
        b.units.map((u) => ({ unit: { id: u.id, title: u.title, order: u.order, sticker: null }, book: { id: b.id, name: b.name }, wordCount: u.wordCount, pack: '' })),
      ),
    }))
    hit.catch(() => { if (indexCache.get(key) === hit) indexCache.delete(key) })
    indexCache.set(key, hit)
  }
  return hit
}

/** Loads (and validates with Zod) a unit's content pack via its manifest. */
export async function loadPack(unitId: string, options?: { verifyGrant?: boolean; signal?: AbortSignal }): Promise<Pack> {
  const hit = packCache.get(unitId)
  if (hit && !options?.verifyGrant) return hit
  const owner = contentOwner
  const manifest = await withOfflineCache(`manifest.${owner}.${unitId}`, () => call(api.GET('/content/units/{unitId}/manifest', { signal: options?.signal, params: { path: { unitId } } })))
  const res = await fetch(manifest.packUrl, { credentials: 'same-origin', signal: options?.signal })
  if (!res.ok) throw new Error(`pack ${unitId}: ${res.status}`)
  const pack = ContentPackSchema.parse(await res.json())
  // Old immutable pilot packs may still be cached on a pupil's tablet.
  for (const word of pack.words) {
    if (word.image?.includes('/img/context-')) {
      word.image = null
      word.imageless = true
      for (const part of word.wordParts ?? []) part.image = null
    }
  }
  if (owner === contentOwner) packCache.set(unitId, pack)
  return pack
}

/**
 * Forget the cached catalog only (packs stay): a student's catalog lists only the books
 * granted to them (decisions.md #75), so it is re-read when home reports other books.
 */
export function clearIndexCache() {
  indexCache.clear()
}

/** Forget cached catalogs (e.g. on logout). */
export function clearContentCache(owner = 'teacher') {
  contentOwner = owner
  indexCache.clear()
  packCache.clear()
}

/** All audio URLs of a pack, for background preloading (spec 10.11). */
export function packAudioUrls(pack: Pack): string[] {
  const urls: string[] = []
  for (const w of pack.words) urls.push(assetUrl(w.audio))
  for (const t of pack.texts)
    for (const s of t.sentences) {
      urls.push(assetUrl(s.audio))
      for (const sub of s.keyExplanation?.substitutions ?? []) urls.push(assetUrl(sub.audio))
    }
  for (const p of Object.values(pack.phonemeAudio)) urls.push(assetUrl(p))
  return urls
}

export function packImageUrls(pack: Pack): string[] {
  return pack.words.filter((w) => w.image).map((w) => assetUrl(w.image!))
}

export function preloadImages(urls: string[]): Promise<void> {
  return Promise.all(
    urls.map(
      (u) =>
        new Promise<void>((r, reject) => {
          const img = new Image()
          img.onload = () => r()
          img.onerror = () => reject(new Error('图片加载失败'))
          img.src = u
        }),
    ),
  ).then(() => undefined)
}

export function wordById(pack: Pack, id: string): Word | undefined {
  return pack.words.find((w) => w.id === id)
}

export function sentenceById(pack: Pack, id: string | null | undefined): Sentence | undefined {
  if (!id) return undefined
  for (const t of pack.texts) for (const s of t.sentences) if (s.id === id) return s
  return undefined
}

/** The word's example sentence: its own (written for the word) first, else the unit text's. */
export function exampleOf(pack: Pack, word: Word): Sentence | undefined {
  return word.example ?? sentenceById(pack, word.exampleSentenceId)
}

/** Audio of a letter's name (a → "ay"), for spelling a block out; null in older packs. */
export function letterUrl(pack: Pack, letter: string): string | null {
  const p = pack.letterAudio[letter.toLowerCase()]
  return p ? assetUrl(p) : null
}

export function phonemeUrl(pack: Pack, phoneme: string): string | null {
  const p = pack.phonemeAudio[phoneme]
  return p ? assetUrl(p) : null
}

/** Source-page crops may contain the answer. Keep them on word cards, never as quiz clues. */
export function promptImage(word: Word) {
  return word.image?.includes('/img/context-') ? null : word.image
}

/** Compare a typed answer with the word (spec 4.6): case-insensitive, except proper nouns need a capital first letter. */
export function spellingMatches(word: Word, typed: string): boolean {
  const normalize = (s: string) => s.normalize('NFKC').trim().replace(/[’‘]/g, "'")
  const t = normalize(typed)
  if (t.toLowerCase() !== normalize(word.text).toLowerCase()) return false
  if (word.isProperNoun) return t[0] === word.text[0]
  return true
}
