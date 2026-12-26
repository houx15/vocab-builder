import { expect, it } from 'vitest'
import { hasTextbookPreview } from './available'

it('offers the four published primary readers and both junior terms', () => {
  for (const grade of [3, 4, 5, 6, 7, 8, 9]) {
    expect(hasTextbookPreview('pep-test-g' + grade + 'a')).toBe(true)
    expect(hasTextbookPreview('pep-test-g' + grade + 'b')).toBe(grade >= 7)
  }
  for (const other of ['pep-test-g2a', 'pep-test-g10a', 'pep-test-g7a-u1', 'pep-g9b']) {
    expect(hasTextbookPreview(other)).toBe(false)
  }
})
