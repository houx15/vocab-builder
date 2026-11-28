import { ContentIndexSchema, ContentPackSchema, type ContentIndex, type ContentPack } from '../gen/content.zod'

export type Pack = ContentPack
export type Word = Pack['words'][number]
export type Block = Word['phonics'][number]
export type BlockType = Block['type']
export type Text = Pack['texts'][number]
export type Sentence = Text['sentences'][number]

// Prototype: content is served from /content. Phase B: base comes from the signed manifest URL.
const CONTENT_BASE = '/content/'

export const assetUrl = (path: string) => CONTENT_BASE + path

const packCache = new Map<string, Pack>()
let indexCache: ContentIndex | null = null

export async function loadIndex(textbookId = 'tb1'): Promise<ContentIndex> {
  if (indexCache) return indexCache
  const res = await fetch(assetUrl(`${textbookId}/index.json`))
  indexCache = ContentIndexSchema.parse(await res.json())
  return indexCache
}

export async function loadPack(unitId: string): Promise<Pack> {
  const hit = packCache.get(unitId)
  if (hit) return hit
  const idx = await loadIndex()
  const entry = idx.units.find((u) => u.unit.id === unitId)
  if (!entry) throw new Error(`unit ${unitId} not found`)
  const res = await fetch(assetUrl(entry.pack))
  const pack = ContentPackSchema.parse(await res.json())
  packCache.set(unitId, pack)
  return pack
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
        new Promise<void>((r) => {
          const img = new Image()
          img.onload = img.onerror = () => r()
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

export function phonemeUrl(pack: Pack, phoneme: string): string | null {
  const p = pack.phonemeAudio[phoneme]
  return p ? assetUrl(p) : null
}

/** Compare a typed answer with the word (spec 4.6): case-insensitive, except proper nouns need a capital first letter. */
export function spellingMatches(word: Word, typed: string): boolean {
  const t = typed.trim()
  if (t.toLowerCase() !== word.text.toLowerCase()) return false
  if (word.isProperNoun) return t[0] === word.text[0]
  return true
}
