import type { ContentIndex } from '../gen/content.zod'
import type { loadPreview, Preview, PreviewSection, PreviewUnit } from './content'

export type Edition = Awaited<ReturnType<typeof loadPreview>>
export type CatalogUnit = ContentIndex['units'][number]

// Preview IDs are local to a book ("u2", "revision"). A different edition may reuse
// the same number for another lesson, so require the title too. Never guess by position.
export function matchingUnit(book: Preview, bookId: string, unitId: string, title: string): PreviewUnit | undefined {
  return book.units.find((unit) =>
    unitId === `${bookId}-${unit.id}` && title.trim() === unit.title.trim())
}

export function sectionKey(student: string, book: string, edition: Edition, unit: PreviewUnit, section: PreviewSection) {
  const key = 'vb.preview.v2.' + JSON.stringify([student, book, edition.version, unit.id, section.id])
  // A legacy key omitted the unit. Keep its completion only for unambiguous section IDs.
  const legacy = `vb.preview.${student}.${book}.${edition.version}.${section.id}`
  try {
    if (!localStorage.getItem(key) && localStorage.getItem(legacy) === 'done'
      && !edition.book.units.some((u) => u.id !== unit.id && u.sections.some((s) => s.id === section.id))) {
      return legacy
    }
  } catch { /* device storage is optional */ }
  return key
}

export function previewStatus(key: string) {
  try {
    const value = localStorage.getItem(key)
    return value === 'done' || value === 'skipped' ? value : null
  } catch { return null }
}

export function savePreview(key: string, status: 'done' | 'skipped') {
  try {
    if (status === 'done' || previewStatus(key) !== 'done') localStorage.setItem(key, status)
  } catch { /* keep the current reading usable without storage */ }
}
