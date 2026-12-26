import type { ContentIndex } from '../gen/content.zod'
import type { loadPreview, Preview, PreviewUnit } from './content'

export type Edition = Awaited<ReturnType<typeof loadPreview>>
export type CatalogUnit = ContentIndex['units'][number]

// Preview IDs are local to a book ("u2", "revision"). A different edition may reuse
// the same number for another lesson, so require the title too. Never guess by position.
export function matchingUnit(book: Preview, bookId: string, unitId: string, title: string): PreviewUnit | undefined {
  return book.units.find((unit) =>
    unitId === `${bookId}-${unit.id}` && title.trim() === unit.title.trim())
}
