import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { ContentIndexSchema, ContentPackSchema } from '../gen/content.zod'
import { spellingMatches } from '../lib/content'
import { loadPreview } from './content'
import { matchingUnit } from './intro'
import { hasTextbookPreview } from './available'
import { taskSentences } from './readingProgress'
import { readingTurns, turnWords } from './readingTurns'

const dir = process.env.STAGED_BOOKS
it.skipIf(!dir)('validates every textbook reader, practice pack and their media', async () => {
  const base = resolve(dir!)
  const load = (key: string) => JSON.parse(readFileSync(resolve(base, key), 'utf8'))
  const index = ContentIndexSchema.parse(load('content/pep-test/index.json'))
  const books = new Set(index.units.map(x => x.book.id).filter(hasTextbookPreview))
  expect(books.size).toBe(10)
  const check = (obj: unknown, prefix: string) => {
    JSON.stringify(obj, (_, value) => {
      if (typeof value === 'string' && /\.(mp3|webp|svg)$/.test(value)) {
        if (prefix === 'content' && /^shared\/phonemes\/\d\d-[^/]+\.mp3$/.test(value)) return value
        if (!existsSync(resolve(base, prefix, value))) throw new Error('missing ' + prefix + '/' + value)
      }
      return value
    })
  }
  vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: () => load(url.replace(/^\/content\//, 'preview/')) }))
  try {
    for (const bookId of books) {
      const { book } = await loadPreview(bookId, new AbortController().signal)
      check(book, 'preview/pep-test/preview/' + bookId)
      const units = index.units.filter(u => u.book.id === bookId)
      const junior = /^pep-test-g[789][ab]$/.test(bookId)
      if (junior) expect(units.length).toBe(book.units.length)
      for (const unit of book.units) {
        const lines = taskSentences(unit)
        const turns = readingTurns(lines)
        expect(turns.flatMap(t => t.partIds)).toEqual(lines.map(s => s.id))
        for (const turn of turns) {
          expect(turn.boxes.length).toBeGreaterThan(0)
          expect(turnWords(unit, turn).map(w => w.id)).toEqual(turn.wordIds.filter(id =>
            unit.words.find(w => w.id === id)?.text.toLowerCase() !== turn.text.trim().toLowerCase()))
        }
        expect(lines.length).toBeGreaterThan(0)
        expect(new Set(lines.map(s => s.id)).size).toBe(lines.length)
        expect(lines.every(s => !!s.zh.trim() && s.boxes.length && !!book.pages[s.pdfPage])).toBe(true)
        expect(unit.words.every(w => !w.image || ['editorialWordArt', 'existingWordArt'].includes(w.imageSource?.kind ?? ''))).toBe(true)
        if (unit.words.length) expect(units.some(u => matchingUnit(book, bookId, u.unit.id, u.unit.title) === unit)).toBe(true)
      }
      for (const u of units) {
        const pack = ContentPackSchema.parse(load('content/' + u.pack))
        check(pack, 'content')
        const reader = matchingUnit(book, bookId, u.unit.id, u.unit.title)
        expect(pack.words.some(w => w.image?.includes('/img/context-'))).toBe(false)
        // These four-word pilots and the primary review exercises pre-date the full readers.
        if (/^pep-test-g[456]a-u1$/.test(u.unit.id) && pack.words.length === 4) continue
        if (u.unit.id === 'pep-test-g3a-revision' && reader?.words.length === 0) continue
        expect(reader, u.unit.id).toBeDefined()
        const printed = reader!.words.map(w => w.text)
        const practice = pack.words.map(w => w.text)
        // Existing grade 3 word exercises group a few words differently from the printed list.
        if (bookId === 'pep-test-g3a') expect(practice.sort()).toEqual(printed.sort())
        else expect(practice).toEqual(printed)
        expect(pack.words.every(w => spellingMatches(w, w.text))).toBe(true)
      }
    }
  } finally { vi.unstubAllGlobals() }
}, 45_000)
