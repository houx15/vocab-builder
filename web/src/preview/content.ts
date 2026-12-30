import { z } from 'zod'
import { assetUrl } from '../lib/content'

const asset = z.string().regex(/^assets\/(?:[\w.-]+\/)*[\w.-]+\.(mp3|webp|svg|json)$/)
const box = z.tuple([z.number(), z.number(), z.number(), z.number()])
const target = z.object({ wordId: z.string(), start: z.int(), end: z.int(), boxes: z.array(box) })
const sentence = z.object({
  id: z.string(), text: z.string(), zh: z.string(), speaker: z.string().optional(),
  sourceNoteZh: z.string().optional(), pdfPage: z.int(), audio: asset, boxes: z.array(box),
  turn: z.object({ count: z.int().min(2), text: z.string(), audio: asset, boxes: z.array(box).min(1) }).optional(),
  targets: z.array(target), isKeySentence: z.boolean().optional(),
  semanticChunks: z.array(z.object({ en: z.string(), zh: z.string(), audio: asset })),
})
const word = z.object({
  id: z.string(), text: z.string(), zh: z.string(), pos: z.string(), ipa: z.string(),
  exampleSentenceId: z.string().nullish(), glossaryOnlyExample: z.boolean().optional(),
  imageSource: z.object({ kind: z.string() }).nullish(),
  textbookIpa: z.string().nullish(), textbookIpaScope: z.string().nullish(),
  audio: asset, image: asset.nullable(), readingChunks: z.array(z.object({
    text: z.string(), ipa: z.string(), audio: asset.nullable(),
  })),
  wordParts: z.array(z.object({ text: z.string(), zh: z.string(), audio: asset.nullable(), image: asset.nullable().optional() })),
  formPronunciations: z.array(z.object({ text: z.string(), labelZh: z.string(), textbookIpa: z.string(), audio: asset })).optional(),
  grammar: z.object({ noteZh: z.string(), example: z.string() }).nullable(),
})
const section = z.object({
  id: z.string(), title: z.string(), kind: z.string().optional(), sentences: z.array(sentence).min(1),
})
const unit = z.object({
  id: z.string(), title: z.string(), sections: z.array(section).min(1), words: z.array(word),
})
const manifest = z.object({
  schemaVersion: z.literal(1),
  coordinateSystem: z.literal('normalized-top-left-xywh'),
  book: z.object({ title: z.string() }),
  pages: z.record(z.string(), z.object({
    image: asset, width: z.int().positive(), height: z.int().positive(), printedPage: z.int().nullable(),
  })),
  units: z.array(unit).min(1),
})
const index = z.object({ schemaVersion: z.literal(1), manifest: z.string().regex(/^reader\.[a-f0-9]{12}\.json$/) })

export type Preview = z.infer<typeof manifest>
export type PreviewUnit = z.infer<typeof unit>
export type PreviewSection = z.infer<typeof section>
export type PreviewSentence = z.infer<typeof sentence>
export type PreviewWord = z.infer<typeof word>
export type PreviewBox = z.infer<typeof box>

export function sectionTitle(book: Preview, unit: PreviewUnit, section: PreviewSection) {
  const same = unit.sections.filter((s) => s.title === section.title)
  if (same.length === 1) return section.title
  const number = book.pages[section.sentences[0].pdfPage]?.printedPage
  return number != null ? `${section.title} · 第 ${number} 页` : `${section.title} · ${same.indexOf(section) + 1}`
}

export async function loadPreview(bookId: string, signal: AbortSignal) {
  const base = assetUrl(`pep-test/preview/${bookId}/`)
  const read = async (key: string) => {
    const response = await fetch(base + key, { cache: 'no-store', signal })
    if (response.status === 403) throw new Error('这本书还没有开通。')
    if (!response.ok) throw new Error('暂时无法加载教材，请重试。')
    return response.json()
  }
  const { manifest: version } = index.parse(await read('index.json'))
  return { book: manifest.parse(await read(version)), version, base }
}
