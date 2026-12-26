import { afterEach, expect, it } from 'vitest'
import { matchingUnit, type Edition } from './intro'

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
