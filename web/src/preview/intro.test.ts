import { afterEach, expect, it } from 'vitest'
import { matchingUnit, previewStatus, savePreview, sectionKey, type Edition } from './intro'

const units = ['u2', 'u1'].map((id) => ({
  id, title: 'Lesson ' + id, words: [], sections: [{ id: 's1', title: 'Talk', sentences: [] }],
}))
const edition: Edition = {
  version: 'v1', base: '',
  book: { schemaVersion: 1, coordinateSystem: 'normalized-top-left-xywh', book: { title: 'PEP' }, pages: {}, units },
}
afterEach(() => { localStorage.clear() })

it('uses book, unit ID and title even with a reordered or mismatched edition', () => {
  expect(matchingUnit(edition.book, 'g3', 'g3-u2', 'Lesson u2')).toBe(units[0])
  expect(matchingUnit(edition.book, 'g4', 'g3-u2', 'Lesson u2')).toBeUndefined()
  expect(matchingUnit(edition.book, 'g3', 'g3-u1', 'Lesson u2')).toBeUndefined()
  expect(matchingUnit(edition.book, 'g3', 'g3-u2', 'Another lesson')).toBeUndefined()
})

it('isolates repeated section IDs by student, book, version and unit, ignoring ambiguous old records', () => {
  const [a, b] = units
  localStorage.setItem('vb.preview.child.g3.v1.s1', 'done')
  const key = sectionKey('child', 'g3', edition, a, a.sections[0])
  expect(previewStatus(key)).toBeNull()
  savePreview(key, 'done')
  savePreview(key, 'skipped')
  expect(previewStatus(key)).toBe('done')
  expect(previewStatus(sectionKey('child', 'g3', edition, b, b.sections[0]))).toBeNull()
  expect(previewStatus(sectionKey('other', 'g3', edition, a, a.sections[0]))).toBeNull()
  expect(previewStatus(sectionKey('child', 'g4', edition, a, a.sections[0]))).toBeNull()
  expect(previewStatus(sectionKey('child', 'g3', { ...edition, version: 'v2' }, a, a.sections[0]))).toBeNull()
})

it('honors an old completion only when the section has a unique ID in that book', () => {
  const [a] = units
  const single = { ...edition, book: { ...edition.book, units: [a] } }
  localStorage.setItem('vb.preview.child.g3.v1.s1', 'done')
  expect(previewStatus(sectionKey('child', 'g3', single, a, a.sections[0]))).toBe('done')
})
